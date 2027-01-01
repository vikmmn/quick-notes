// Serendipity: opens on the notes grid; a note is a canvas of text boxes and ink; folders are Drive folders.
(function () {
  'use strict';
  var CFG = window.APP_CONFIG;
  var Drive = window.Drive;
  var N = window.Notes;
  var TASK = N.TASK;
  var LIB = window.QNLib;

  var notes = {};
  var store = N.Store();
  // (3.44.1) the speed log: how long a save to the device takes (written to IndexedDB, to resolve). notes.js is untouched.
  (function () { var put = store.put; store.put = function (n) { var t0 = performance.now(), p = put.apply(store, arguments); return p && p.then ? p.then(function (r) { QNPerf.rec(5, performance.now() - t0); return r; }) : p; }; })();
  var S = { view: 'list', cur: null, canvas: null, folder: null, label: null, q: '', scopeAll: false, expanded: {}, saveTimer: null, lastOpened: null };
  try { S.expanded = JSON.parse(localStorage.getItem('qn-expanded') || '{}'); } catch (e) {}
  var PREF = { tool: 'hand', pen: { c: 'ink', s: 3 }, hl: '#f2c94c' };
  try { Object.assign(PREF, JSON.parse(localStorage.getItem('qn-pen') || '{}')); } catch (e) {}

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function icon(name) { return '<svg class="i"><use href="#i-' + name + '"/></svg>'; }
  function live() { return Object.keys(notes).map(function (k) { return notes[k]; }).filter(function (n) { return !n.deleted; }); }
  function allLabels() {
    var seen = {};
    live().forEach(function (n) { (n.labels || []).forEach(function (l) { seen[l.toLowerCase()] = seen[l.toLowerCase()] || l; }); });
    return Object.keys(seen).map(function (k) { return seen[k]; }).sort(function (a, b) { return a.localeCompare(b); });
  }
  function fmtWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var today = new Date().toDateString() === d.toDateString();
    return today ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
      : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
  }
  function toast(text, btn, fn, ms) {
    $('toastText').textContent = text;
    $('toastBtn').textContent = btn || '';
    $('toastBtn').classList.toggle('hidden', !btn);
    $('toastBtn').onclick = function () { hideToast(); if (fn) fn(); };
    $('toast').classList.remove('hidden');
    clearTimeout(toast.t);
    toast.t = setTimeout(hideToast, ms || 4500);
    clearInterval(toast.p); toast.p = setInterval(placeToast, 250); placeToast(); // (#268) a menu may open while it shows
  }
  function hideToast() { $('toast').classList.add('hidden'); clearInterval(toast.p); }
  // (#268) While a menu or a tool's card is open, a message shows above it (or below, if it is at the top), never over it.
  function placeToast() {
    var t = $('toast'), open = document.querySelectorAll('#pop:not(.hidden), #newMenu:not(.hidden), #noteMenu:not(.hidden), #viewMenu:not(.hidden), #tabList:not(.hidden), #voExit:not(.hidden), .tool-opts:not(.hidden), .sp-win.rowy, .sp-win:not(.rowy) .sp-ft'); // (3.104) nor over the space's buttons
    t.style.bottom = '';
    if (!open.length) return;
    var H = window.innerHeight;
    for (var n = 0; n <= open.length; n++) {
      var a = t.getBoundingClientRect(), hit = null;
      [].forEach.call(open, function (m) { var r = m.getBoundingClientRect(); if (r.height && a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top) hit = r; });
      if (!hit) return;
      var up = H - hit.top + 8;
      t.style.bottom = (up + a.height <= H - 8 ? up : Math.max(8, H - hit.bottom - 8 - a.height)) + 'px';
    }
  }

  // ---------- Sheets (our own dialogs) ----------
  function openSheet(html, onClick, onSubmit) {
    if ($('sheetBack').classList.contains('hidden')) S.sheetState = history.state; // the back button closes the sheet, nothing more
    $('sheet').innerHTML = html;
    $('sheetBack').classList.remove('hidden');
    $('sheet').onclick = function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'close') return closeSheet();
      if (onClick) onClick(b.dataset.act, b, e);
    };
    $('sheet').onsubmit = function (e) { e.preventDefault(); if (onSubmit) onSubmit(e); };
    $('sheet').oninput = null; $('sheet').onchange = null;
    var f = $('sheet').querySelector('input[autofocus]');
    if (f) setTimeout(function () { f.focus(); f.select(); }, 60);
  }
  function closeSheet() { $('sheetBack').classList.add('hidden'); $('sheet').innerHTML = ''; var done = S.sheetDone; S.sheetDone = null; if (done) done(); }
  function sheetError(msg) { var e = $('sheet').querySelector('.err'); if (e) e.textContent = msg; }
  $('sheetBack').addEventListener('click', function (e) { if (e.target === $('sheetBack')) closeSheet(); });

  // ---------- Folders ----------
  function tree() { return sync.tree(); }
  function rootId() { return sync.root(); }
  function folderOf(n) { return n.folderId || sync.inbox() || null; }
  function childrenOf(id) {
    var t = tree();
    return Object.keys(t).map(function (k) { return t[k]; }).filter(function (f) { return f.parentId === id; })
      .sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
  }
  function pathOf(id) {
    var t = tree(), out = [];
    for (var f = t[id]; f; f = t[f.parentId]) out.unshift(f);
    return out;
  }
  function inSubtree(fid, top) { for (var t = tree(), f = fid; f; f = t[f] && t[f].parentId) if (f === top) return true; return false; }
  // (3.48.0, #175) Notes per folder, counted in one pass and kept until the current task ends: the folders drawer counted
  // every note again for every folder (and every label), 0.15 to 0.7 s on the Tab S6 Lite with 5,400 notes.
  var countMemo = null;
  function countIn(id) {
    if (!countMemo) {
      var t = tree(), m = {};
      live().forEach(function (n) { for (var f = folderOf(n), hops = 0; f && hops < 64; f = t[f] && t[f].parentId, hops++) m[f] = (m[f] || 0) + 1; });
      countMemo = m; setTimeout(function () { countMemo = null; }, 0);
    }
    return countMemo[id] || 0;
  }
  function folderName(id) { var f = tree()[id]; return f ? f.name : id === rootId() ? sync.rootName() : ''; }

  // ---------- Files linked from notes (Keep images, recordings) live in an Attachments folder in Drive ----------
  var imgCache = {}, attIndex = null;
  function attachments() {
    if (!attIndex) attIndex = (async function () {
      var t = tree(), map = {};
      var ids = Object.keys(t).filter(function (k) { return t[k].name === 'Attachments'; });
      for (var i = 0; i < ids.length; i++) (await Drive.list(ids[i])).forEach(function (f) { map[f.name] = f.id; });
      return map;
    })().catch(function () { attIndex = null; return {}; });
    return attIndex;
  }
  async function attachmentUrl(name) {
    if (imgCache[name]) return imgCache[name];
    var map = await attachments(), id = map[name];
    if (!id) { attIndex = null; return null; }
    imgCache[name] = URL.createObjectURL(await Drive.readBlob(id));
    return imgCache[name];
  }
  function isLocalRef(src) { return src && !/^(https?:|data:|blob:|mailto:|#)/i.test(src); }
  function refName(src) { try { return decodeURIComponent(String(src).split('/').pop()); } catch (e) { return String(src).split('/').pop(); } }
  window.QNResolveImg = function (src, img) {
    if (!isLocalRef(src)) { img.src = src; return; }
    var name = refName(src);
    img.title = name; img.classList.add('pending');
    attachmentUrl(name).then(function (u) { if (u) { img.src = u; img.classList.remove('pending'); } }).catch(function () {});
  };
  function resolveImagesIn(root) {
    Array.prototype.forEach.call(root.querySelectorAll('img[data-src]'), function (img) {
      var src = img.getAttribute('data-src'); img.removeAttribute('data-src'); window.QNResolveImg(src, img);
    });
  }

  // ---------- Sync ----------
  var sync = N.Sync(store, notes, {
    status: renderStatus,
    changed: function (ids, own) {
      if (S.view === 'list') renderList();
      else if (S.cur && ids.indexOf(S.cur.id) > -1) {
        if (!notes[S.cur.id] && !S.cur.isDraft) { closeNote(); showList(); return; }
        // (3.67) this device's own save reaching Drive changes nothing on the page: no reopen (it dropped the selection,
        // the Vector path being placed and the Curve being edited; maybe #161)
        if (own && own[S.cur.id] === ids.filter(function (x) { return x === S.cur.id; }).length && !S.cur.conflict) { renderMeta(); return; }
        if (!S.cur.dirty && !editingNow()) reopen();
        else { renderConflict(); renderMeta(); }
      }
    },
    // (3.36) Combining a note changed on two devices: not while it is being typed in; then show the combined note.
    busy: function (id) { return !!(S.cur && S.cur.id === id && editingNow()); },
    drawing: function () { return !!(S.canvas && S.canvas.busy && S.canvas.busy()); },
    flush: function (id) { if (S.cur && S.cur.id === id && S.canvas && S.canvas.flush) S.canvas.flush(); },
    merged: function (id) { if (S.view !== 'list' && S.cur && notes[id] === S.cur && !editingNow()) reopen(); },
    progress: function (n, total) { if (S.view === 'list') $('emptyMsg').textContent = 'Getting notes from Drive… ' + n + ' of ' + total; },
    folders: function () { if (S.view === 'list') renderList(); if (!$('drawer').classList.contains('hidden')) renderTree(); renderMeta(); }
  });
  // (3.27) Also while typing waits to carry on after coming back from another app: the caret was only taken away.
  function editingNow() { return !!(S.canvas && S.canvas.resuming && S.canvas.resuming()) || document.activeElement && $('editorView').contains(document.activeElement) && document.activeElement !== document.body; }

  // ---------- Is everything in Drive? ----------
  // A small cloud at the top answers that at a glance: a tick when every note is in Drive, an arrow while
  // changes are on their way, a struck-out cloud when offline (notes are safe on this device), and amber
  // with a banner only when something needs you.
  function health(st) {
    st = st || sync.status();
    var w = st.waiting.length, now = Date.now();
    var oldest = st.waiting.reduce(function (m, n) { var t = Date.parse(n.updated) || now; return Math.min(m, t); }, now);
    var age = now - oldest, many = function (k, one, more) { return k === 1 ? one : k + ' ' + more; };
    if (st.phase === 'signin') return Drive.signedInBefore() || w
      ? { s: 'attention', text: (w ? many(w, 'One change is', 'changes are') + ' only on this phone. ' : '') + 'Sign in to Google so notes reach Drive.', act: 'signin', btn: 'Sign in' }
      : { s: 'attention', text: 'Sign in to Google to keep your notes in Drive.', act: 'signin', btn: 'Sign in' };
    if (st.phase === 'offline') return w && age > 24 * 3600e3
      ? { s: 'attention', text: 'Offline for a while: ' + many(w, 'one change is', 'changes are') + ' only on this phone. They go to Drive when you\'re online.' }
      : { s: 'offline', text: w ? 'Offline. ' + many(w, 'One change is', 'changes are') + ' saved on this phone and will go to Drive when you\'re back online.' : 'Offline. Every note is in Drive; new changes wait on this phone.' };
    if (st.phase === 'error' && w) return { s: 'attention', text: 'Drive had a problem: ' + ((st.error && st.error.message) || 'unknown') + '. Your notes are safe on this phone.', act: 'sync', btn: 'Try again' };
    if (w && age > 10 * 60000 && st.phase !== 'syncing') return { s: 'attention', text: many(w, 'One change hasn\'t', 'changes haven\'t') + ' reached Drive yet.', act: 'sync', btn: 'Sync now' };
    if (st.phase === 'syncing' || w) return { s: 'busy', text: w ? 'Sending ' + many(w, 'one change', 'changes') + ' to Drive…' : 'Checking Drive…' };
    return { s: 'ok', text: 'Every note is in Google Drive › ' + sync.rootName() + '.' + (st.lastSynced ? ' Checked at ' + new Date(st.lastSynced).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + '.' : '') };
  }
  var CLOUD = {
    ok: '<path d="M7 18.5h10.5a4 4 0 00.6-7.95A6 6 0 006.6 9.1 4.75 4.75 0 007 18.5z"/><path d="M9.5 13.6l2 2 3.8-3.9"/>',
    busy: '<path d="M7 18.5h10.5a4 4 0 00.6-7.95A6 6 0 006.6 9.1 4.75 4.75 0 007 18.5z"/><path d="M12 16v-5M9.8 13l2.2-2.2 2.2 2.2"/>',
    offline: '<path d="M7 18.5h10.5a4 4 0 00.6-7.95A6 6 0 006.6 9.1 4.75 4.75 0 007 18.5z"/><path d="M4 4l16 16"/>',
    attention: '<path d="M7 18.5h10.5a4 4 0 00.6-7.95A6 6 0 006.6 9.1 4.75 4.75 0 007 18.5z"/><path d="M12 10.5v3.2M12 16.2v.1"/>'
  };
  var syncAt = 0;
  function renderStatus(st) {
    st = st || sync.status();
    if (st.phase === 'syncing') { if (!syncAt) syncAt = performance.now(); } else if (syncAt) { QNPerf.rec(6, performance.now() - syncAt); syncAt = 0; } // (3.44.1) the speed log: one sync, start to end
    var h = health(st);
    ['syncPill', 'syncPill2'].forEach(function (id) {
      $(id).innerHTML = '<svg class="i" viewBox="0 0 24 24">' + CLOUD[h.s] + '</svg>';
      $(id).className = 'icon cloud ' + h.s;
      $(id).setAttribute('aria-label', h.text);
      $(id).title = h.text;
    });
    var bn = $('syncBanner');
    bn.classList.toggle('hidden', h.s !== 'attention');
    if (h.s === 'attention') {
      bn.querySelector('span').textContent = h.text;
      var btn = bn.querySelector('button');
      btn.classList.toggle('hidden', !h.btn); btn.textContent = h.btn || ''; btn.dataset.act = h.act || '';
    }
    if (S.sheet === 'sync') renderSyncSheet();
    renderMeta();
  }
  async function healthAction(act) {
    if (act === 'signin') { try { await Drive.signIn(); sync.run({ pull: true }); } catch (e) { toast(e.message); } }
    if (act === 'sync') sync.run({ pull: true, full: true });
    if (act === 'review') renderSyncSheet();
  }
  $('syncBanner').querySelector('button').onclick = function () { healthAction(this.dataset.act); };
  function renderSyncSheet() {
    var st = sync.status(), h = health(st), items = st.waiting;
    S.sheet = 'sync';
    openSheet('<h2>' + (h.s === 'ok' ? 'All saved in Drive' : h.s === 'offline' ? 'Offline' : h.s === 'busy' ? 'Saving to Drive' : 'Needs a look') + '</h2><p>' + esc(h.text) + '</p>' +
      (items.length ? '<ul>' + items.slice(0, 30).map(function (n) {
        return '<li data-open="' + esc(n.id) + '" style="cursor:pointer">' + esc(n.title || N.fileName(n).replace(/^\S+ \S+ |\.md$/g, '')) + (n.conflict ? ' — combining changes from two devices' : n.deleted ? ' — to delete' : '') + '</li>';
      }).join('') + (items.length > 30 ? '<li>…and ' + (items.length - 30) + ' more</li>' : '') + '</ul>' : '') +
      '<p style="font-size:13px">Notes are saved on this phone the moment you type, then copied to Drive. While the phone sleeps, Android keeps sending them in the background.</p>' +
      '<div class="row">' + (h.act === 'signin' ? '<button class="primary" data-act="signin" type="button">Sign in with Google</button>' : '') +
      '<button data-act="sync" type="button"' + (st.phase === 'syncing' ? ' disabled' : '') + '>Sync now</button><button data-act="close" type="button">Close</button></div>',
    function (act) { if (act === 'signin' || act === 'sync') healthAction(act); });
    $('sheet').querySelectorAll('[data-open]').forEach(function (li) {
      li.onclick = function () { var n = notes[li.dataset.open]; if (n && !n.deleted) { closeSheet(); openNote(n); } };
    });
  }
  $('syncPill').onclick = $('syncPill2').onclick = function () { renderSyncSheet(); };
  var _close = closeSheet;
  closeSheet = function () { S.sheet = null; _close(); };

  // Renew the sign-in on your first tap once it has run out (or is about to).
  var lastRenew = 0;
  document.addEventListener('click', function () {
    if (Drive.demo || Drive.persistent || !Drive.signedInBefore() || !navigator.onLine) return; // the sign-in helper renews by itself
    if (Drive.signedIn() && Drive.minutesLeft() > 6) return;
    if (Date.now() - lastRenew < 60000) return;
    lastRenew = Date.now();
    var wasOut = !Drive.signedIn();
    Drive.signIn().then(function () { if (wasOut) sync.run({ pull: true }); }).catch(function () {});
  }, true);

  // ---------- Saving ----------
  function touchNote(n) {
    if (n.isDraft) {
      if (N.isEmpty(n)) return;
      delete n.isDraft;
      notes[n.id] = n;
    }
    n.updated = new Date().toISOString();
    n.dirty = true;
    var nf = folderOf(n); if (nf && PREF.lastNoteFolder !== nf) { PREF.lastNoteFolder = nf; savePref(); }
    n.v = (n.v || 0) + 1;
    n.body = N.bodyOf(n);
    if (n === S.cur) {
      clearTimeout(S.saveTimer);
      S.saveTimer = setTimeout(function () { saveNow(true); }, 600);
    } else store.put(n);
    sync.schedule(n.fileId ? 2500 : 8000); // a new note waits a little, so its file name gets more than the first letters
    renderStatus();
  }
  function saveNow(idle) {
    clearTimeout(S.saveTimer);
    // Saving a big drawing takes a moment; never in the middle of a stroke.
    if (S.canvas && S.canvas.busy && S.canvas.busy()) { S.saveTimer = setTimeout(function () { saveNow(idle); }, 400); return; }
    if (!S.cur || S.cur.isDraft || !notes[S.cur.id]) return;
    var n = S.cur; // (3.38) in a quiet moment when the browser offers one (within 2 s)
    // (3.44.6, #175) The quiet moment can come after the pen is down again (a heavy save is about 0.3 s on the Tab S6 Lite):
    // then it waits for the stroke to end, and still saves this same note.
    if (idle && window.requestIdleCallback) requestIdleCallback(function go() {
      if (S.canvas && S.canvas.busy && S.canvas.busy()) { setTimeout(function () { requestIdleCallback(go, { timeout: 2000 }); }, 400); return; }
      store.put(n, true);
    }, { timeout: 2000 }); else store.put(n, true); // (3.70, #175) the open note is saved in pieces (notes.js Store)
  }

  // ---------- Home: the notes grid ----------
  function taskify(html) {
    var i = 0;
    return html.replace(/<li>(\s*<p>)?\[( |x|X)\]\s?/g, function (_, p, x) {
      var done = x !== ' ';
      return '<li class="task' + (done ? ' done' : '') + '"><label class="tk"><input type="checkbox" data-tick="' + (i++) + '"' + (done ? ' checked' : '') + ' aria-label="Tick"></label>' + (p || '');
    });
  }
  function preview(n) {
    var md = String(n.body || '').replace(/<\/?(u|mark|span|s|sub|sup)[^>]*>/gi, '').replace(/<br\s*\/?>/gi, ' '); // (3.73) a line break in a table cell
    if (md.length > 1600) md = md.slice(0, 1600);
    var html = taskify(LIB.md.render(md)).replace(/<img src="(?!https?:|data:|blob:)([^"]*)"/g, '<img class="qn-img" data-src="$1"');
    return '<div class="prev' + (n.body.length > 500 || n.body.split('\n').length > 12 ? ' long' : '') + '">' + html + '</div>';
  }
  // A note with drawings shows a small picture of its page (text where it sits, drawings over it), so it can be
  // recognised while scrolling (3.18; before, the text came first and a little drawing under it).
  // (3.78, #285) In two steps, so the list can keep the place of a picture and draw it a moment later: pageBox (where
  // everything on the page is) and pageInner (what is drawn there).
  function pageBox(n, region) {
    var I = window.QNInk, layers = I.normalize(n.ink), ib = I.boundsOf(layers.filter(function (l) { return l.vis; }));
    var abH = {}; layers.forEach(function (l) { (l._ab || []).forEach(function (a) { if (a.tb) abH[a.tb] = a.h; }); });
    var bx = (n.boxes || []).filter(function (b) { return b.st || b.md && b.md.trim(); }).map(function (b) {
      var P = b.st && window.QNCanvas.paper(b), w = b.w || (P ? P.w : 560), per = Math.max(10, (P ? w - 32 : w) / 8.6), h = P ? 36 : 8;
      String(window.QNPart.of(b)).split('\n').forEach(function (l) { h += Math.max(1, Math.ceil(l.length / per)) * (/^#/.test(l) ? 30 : 24); });
      h = Math.min(h, 1400); if (P) h = Math.max(P.h, h, abH[b.id] || 0); // (3.92.1, #321) paper: its size on the page, or as high as its words need
      return { b: b, x: b.x, y: b.y, w: w, h: h, P: P };
    });
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    bx.concat(ib ? [ib] : []).forEach(function (r) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); });
    if (x0 === Infinity) return null;
    var pad = 12; x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
    var W = x1 - x0, H = y1 - y0; // the whole page; two fingers zoom into it and move it (3.19)
    if (region) { x0 = region.x; y0 = region.y; W = Math.max(1, region.w); H = Math.max(1, region.h); } // a part of it (a link)
    return { vb: x0 + ' ' + y0 + ' ' + W + ' ' + H, bx: bx, layers: layers };
  }
  function pageInner(p) {
    var parts = [];
    p.bx.slice().sort(function (a, b) { return (b.P ? b.w * b.h : 0) - (a.P ? a.w * a.h : 0); }).forEach(function (r) { // paper under plain text, bigger paper under smaller
      parts.push('<foreignObject x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '"><div xmlns="http://www.w3.org/1999/xhtml" class="mp-box' + (r.P ? ' pp' + (r.P.dk ? ' dk' : '') + '" style="background:' + esc(r.P.col) : '') + '">' +
        window.QNTab.html(r.b.pt ? null : r.b.tb, r.b.pt ? null : r.b.hr, taHtml(r.b.pt ? null : r.b.ta, LIB.md.render(String(window.QNPart.of(r.b)).slice(0, 1500).replace(/<\/?(u|mark|span|s|sub|sup)[^>]*>/gi, '')).replace(/<img[^>]*>/g, ''))) + '</div></foreignObject>');
    });
    return parts.join('') + window.QNInk.svgFor(p.layers, 'mp' + (++pagePreview.n) + '-', 0, 0, true);
  }
  var linSeen = {}; // (3.86) other notes shown as cards in Nest
  function plainWords(t) { return String(t || '').replace(/<[^>]*>/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:#{1,6}|>|[-*+] \[[ xX]\]|[-*+]|\d+\.)\s+/gm, '').replace(/[*_`~=]{2}|`/g, '').replace(/\s+/g, ' ').trim(); }
  function taHtml(ta, h) { // (3.92) a preview's text aligned as on the page (ta: see notes.js)
    var N = { c: 'center', r: 'right', j: 'justify' }, i = 0, m = {}; if (!ta) return h; if (typeof ta === 'string') return '<div style="text-align:' + N[ta] + '">' + h + '</div>';
    ta.forEach(function (q) { m[q[0]] = N[q[1]]; }); return h.replace(/<(p|h[1-6]|li|t[dh])>(?!\s*<(?:p|ul|ol|\/))/g, function (t, k) { var a = m[i++]; return a ? '<' + k + ' style="text-align:' + a + '">' : t; });
  }
  function pagePreview(n, region) {
    var p = pageBox(n, region);
    return p ? '<svg class="mini-page" viewBox="' + p.vb + '" preserveAspectRatio="xMidYMin meet">' + pageInner(p) + '</svg>' : '';
  }
  pagePreview.n = 0;
  // ---- Links between notes (3.21): a note, or a part of one, shown live inside another; tap Open to go there ----
  // The link is plain text (qn://note/<id>#x,y,w,h), so it travels by copy and paste like any link.
  function noteLinkOf(src) {
    var m = /^qn:\/\/note\/([^#\s]+)(?:#(-?[\d.]+),(-?[\d.]+),([\d.]+),([\d.]+))?/.exec(src || '');
    if (!m) return null;
    var c = /[#&]c=([\w-]+)/.exec(src || ''); // (3.59) a link back to a card: its id (the box before it is where it was, for older versions)
    return { id: decodeURIComponent(m[1]), r: m[2] != null ? { x: +m[2], y: +m[3], w: +m[4], h: +m[5] } : null, c: c ? c[1] : null };
  }
  function noteById(id) { return live().filter(function (x) { return x.id === id; })[0] || null; }
  function copyNoteLink(n, b) {
    if (!n) return;
    var t = 'qn://note/' + encodeURIComponent(n.id) + (b ? '#' + [b.x, b.y, b.w, b.h].map(function (v) { return Math.round(v); }).join(',') : '');
    var done = function () { toast((b ? 'Link to this part' : 'Link to this note') + ' copied. In another note, hold the Add button to put it there.', null, null, 4000); };
    S.copiedLink = t;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, done); else done();
  }
  async function placeNoteLink(t, kind) {
    var L = noteLinkOf(t), n = L && noteById(L.id);
    if (!n) { toast('That note isn\'t here (deleted, or not synced yet).'); return; }
    if (S.cur && n.id === S.cur.id && !L.r) { toast('That is a link to this same note.'); return; }
    if (kind === 'card') { S.canvas.placeMedia({ src: t, mk: 'notecard', ttl: n.title || 'Untitled' }, 320, 76); return; }
    var r = L.r || { w: 520, h: 360 }, k = Math.min(1, 560 / Math.max(r.w, r.h * 1.2));
    S.canvas.placeMedia({ src: t, mk: 'note', ttl: n.title || 'Untitled' }, Math.max(220, r.w * k), Math.max(140, r.h * k + 34));
  }
  window.QNInk.noteView = function (src) {
    var L = noteLinkOf(src), n = L && noteById(L.id);
    if (!n) return '<div class="emb-bar"><span>A note that isn\'t here (deleted, or not synced yet)</span></div>';
    var pic = pagePreview(n, L.r) || '<div class="emb-empty">' + esc(n.title || 'Untitled') + '</div>';
    return '<div class="emb-bar"><span>' + esc(n.title || 'Untitled') + (L.r ? ' · part' : '') + '</span><a class="emb-live emb-open" data-qn="' + esc(src) + '">Open ↗</a></div>' +
      pic.replace('class="mini-page"', 'class="mini-page emb-mini"');
  };
  document.addEventListener('click', function (e) { // Open ↗ on a linked note: go there, to that part
    var a = e.target.closest && e.target.closest('.emb-open'); if (!a) return;
    e.preventDefault(); e.stopPropagation();
    var L = noteLinkOf(a.dataset.qn), n = L && noteById(L.id); if (!n) return;
    if (S.canvas) S.canvas.flush();
    openNote(n, false, 'tab'); // in a new tab, so the note you came from stays open (#53)
    if (L.r) setTimeout(function () { if (S.canvas && S.cur === n) S.canvas.showRect(L.r); }, 350);
  }, true);
  // Links in a note's text (3.26): a note link (qn://note/…, as the Obsidian copy makes from [[links]]) opens that
  // note; a link to a file in Attachments opens the file. A tap while the text is being written still just places the
  // cursor, so the link's words can be changed.
  var writingAtDown = false;
  document.addEventListener('pointerdown', function (e) {
    var ed = e.target.closest && e.target.closest('[contenteditable="true"]');
    writingAtDown = !!(ed && document.activeElement === ed);
  }, true);
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]'); if (!a || a.closest('.emb, .card, #sheet')) return;
    var href = a.getAttribute('href') || '', ed = a.closest('[contenteditable]');
    var L = noteLinkOf(href), local = !L && isLocalRef(href) && /^Attachments\//.test(href);
    if (!L && !local) return;
    e.preventDefault();
    if (ed && writingAtDown && !e.ctrlKey && !e.metaKey) { // writing: the tap places the cursor; a second tap on it opens
      if (S.linkTap === a && Date.now() - S.linkTapAt < 2500) { S.linkTap = null; }
      else { S.linkTap = a; S.linkTapAt = Date.now(); toast('Tap the link again to open it.', null, null, 2000); return; }
    }
    e.stopPropagation();
    if (local) {
      var w = window.open('', '_blank');
      attachmentUrl(refName(href)).then(function (u) { if (u && w) w.location = u; else { if (w) w.close(); toast('That file isn\'t in Drive yet, or you are offline.'); } });
      return;
    }
    var n = noteById(L.id);
    if (!n) { toast('That note isn\'t here (deleted, or not synced yet).'); return; }
    if (S.cur && S.canvas) S.canvas.flush();
    var there = function () { if (!S.canvas || S.cur !== n) return; if (!(L.c && S.canvas.showBox(L.c)) && L.r) S.canvas.showRect(L.r); };
    if (S.cur === n && S.canvas) { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); there(); return; } // (3.59) a link back to a card on this page: go to it
    openNote(n, false, 'tab');
    setTimeout(there, 350);
  }, true);
  // Notes that link to this one (3.26): in their text, or as a linked note on their page.
  function linkedFrom(n) {
    var key = 'qn://note/' + encodeURIComponent(n.id);
    return live().filter(function (x) {
      if (x.id === n.id) return false;
      if (String(x.body || '').indexOf(key) >= 0) return true;
      return (x.ink || []).some(function (l) { return (l.items || []).some(function (it) { return it.t === 'i' && String(it.src || '').indexOf(key) === 0; }); });
    }).sort(function (a, b) { return String(b.updated).localeCompare(String(a.updated)); });
  }
  function linkedFromSheet(n) {
    var list = linkedFrom(n);
    openSheet('<h2>Linked from</h2>' + (list.length ? '<p>' + list.length + ' note' + (list.length > 1 ? 's link' : ' links') + ' here.</p><ul class="linked">' + list.slice(0, 200).map(function (x) {
      return '<li data-open="' + esc(x.id) + '" style="cursor:pointer;padding:6px 0"><b>' + esc(x.title || 'Untitled') + '</b></li>';
    }).join('') + '</ul>' : '<p>No other note links here yet. Copy a link to this note (in the ••• menu) and add it to another note.</p>') +
      '<div class="row"><button type="button" data-act="close">Close</button></div>');
    $('sheet').querySelectorAll('[data-open]').forEach(function (li) {
      li.onclick = function () { var x = notes[li.dataset.open]; if (x && !x.deleted) { closeSheet(); if (S.canvas) S.canvas.flush(); openNote(x); } };
    });
  }
  // How a note's preview was enlarged in the list stays that way (3.24.1): the part of a page picture, or the size of a text preview.
  var PZ = {};
  try { PZ = JSON.parse(localStorage.getItem('qn-pz') || '{}') || {}; } catch (e) {}
  function pzGet(id) { return PZ[id] || {}; }
  function pzSet(id, v) { if (v && (v.vb || v.fs)) PZ[id] = v; else delete PZ[id]; try { localStorage.setItem('qn-pz', JSON.stringify(PZ)); } catch (e) {} }
  // Two fingers on a page picture: pinch to zoom, move to look around (one finger still scrolls the list). On a text
  // preview, pinch makes the text bigger or smaller. Double tap puts it back.
  (function () {
    var pz = null, swallowTap = 0, tz = null;
    function cardId(el) { var c = el.closest && el.closest('.card'); return c && c.dataset.id; }
    function vb(svg) { return svg.getAttribute('viewBox').split(/\s+/).map(Number); }
    function mid(t) { return [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2]; }
    function dist(t) { return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY); }
    document.addEventListener('touchstart', function (e) {
      var tx = e.touches.length === 2 && e.target.closest && e.target.closest('.card .prev, .to-card .prev');
      if (tx) {
        if (!tx.dataset.fs0) tx.dataset.fs0 = parseFloat(getComputedStyle(tx).fontSize) || 15;
        tz = { el: tx, fs: parseFloat(getComputedStyle(tx).fontSize) || 15, d: dist(e.touches) };
        e.preventDefault(); return;
      }
      var svg = e.target.closest && e.target.closest('.mini-page');
      if (!svg || e.touches.length !== 2 || svg.closest('.emb')) return; // (#260) an embedded note zooms with its page only
      if (!svg.dataset.vb0) svg.dataset.vb0 = svg.getAttribute('viewBox');
      pz = { svg: svg, v: vb(svg), m: mid(e.touches), d: dist(e.touches), r: svg.getBoundingClientRect() };
      e.preventDefault();
    }, { passive: false });
    document.addEventListener('touchmove', function (e) {
      if (tz && e.touches.length === 2) { e.preventDefault(); tz.el.style.fontSize = Math.max(9, Math.min(60, tz.fs * dist(e.touches) / tz.d)) + 'px'; tz.el.dataset.fs = parseFloat(tz.el.style.fontSize); swallowTap = Date.now(); return; }
      if (!pz || e.touches.length !== 2) return;
      e.preventDefault();
      var v = pz.v, r = pz.r, k = v[2] / r.width; // page units per screen pixel (the picture keeps its proportions)
      var s = Math.max(0.05, Math.min(20, dist(e.touches) / pz.d)), m = mid(e.touches);
      var px = v[0] + (pz.m[0] - r.left) * k, py = v[1] + (pz.m[1] - r.top) * (v[3] / r.height); // the page point under the fingers
      var w = v[2] / s, h = v[3] / s;
      var nx = px - (m[0] - r.left) * (w / r.width), ny = py - (m[1] - r.top) * (h / r.height);
      pz.svg.setAttribute('viewBox', nx + ' ' + ny + ' ' + w + ' ' + h);
      swallowTap = Date.now();
    }, { passive: false });
    document.addEventListener('touchend', function (e) {
      if (e.touches.length >= 2) return;
      if (tz) { var ti = cardId(tz.el); if (ti) pzSet(ti, Object.assign({}, pzGet(ti), { fs: Math.round(parseFloat(tz.el.style.fontSize) * 10) / 10 })); tz = null; }
      if (pz) { var pi = cardId(pz.svg); if (pi && pz.svg.closest('#listView')) pzSet(pi, Object.assign({}, pzGet(pi), { vb: pz.svg.getAttribute('viewBox') })); pz = null; }
    });
    // The page picture just pinched: don't open the note when the fingers lift; a double tap puts it back.
    document.addEventListener('click', function (e) {
      if (Date.now() - swallowTap < 450 && e.target.closest && e.target.closest('.mini-page, .card .prev, .to-card .prev')) { e.stopPropagation(); e.preventDefault(); }
    }, true);
    document.addEventListener('dblclick', function (e) {
      var svg = e.target.closest && e.target.closest('.mini-page'); if (svg && svg.dataset.vb0) { svg.setAttribute('viewBox', svg.dataset.vb0); var di = cardId(svg); if (di) pzSet(di, Object.assign({}, pzGet(di), { vb: null })); e.stopPropagation(); }
      var tp = e.target.closest && e.target.closest('.card .prev, .to-card .prev'); if (tp && tp.dataset.fs) { tp.style.fontSize = ''; delete tp.dataset.fs; var dj = cardId(tp); if (dj) pzSet(dj, Object.assign({}, pzGet(dj), { fs: null })); e.stopPropagation(); }
    }, true);
  })();
  // (3.40, #118) A note on a coloured or textured page shows that page behind its card (the grid is left out, so
  // the picture stays readable). One CSS rule per kind of page, made the first time it is needed.
  var BGK = {}, bgStyleEl = null; // (3.41.4) was named bgSheet, which overwrote the function that opens the Grid / Texture sheet
  // (3.61, B1) A note's paper on its tile: the texture and colour as before, and now the grid too, faintly (a note with only a
  // grid used to show a plain tile). The rule is made once per page setting; its name comes from the whole setting (it used to be a
  // fingerprint of the picture's tail, the same for every texture of the same size).
  var BGKP = {};
  function cardBg(n) {
    if (!n || !n.page || !window.QNBg) return '';
    try {
      var dk = document.documentElement.dataset.shade === 'grey', pk = n.page + '|' + dk;
      if (BGKP[pk] != null) return BGKP[pk];
      var o = window.QNBg.parse(n.page); o.go = Math.min(o.go == null ? 0.18 : o.go, 0.1);
      var C = window.QNBg.css(window.QNBg.stringify(o), dk); if (!C.color && !C.image) return (BGKP[pk] = '');
      var key = 'b' + (Object.keys(BGKP).length).toString(36) + Date.now().toString(36).slice(-3);
      if (!bgStyleEl) { bgStyleEl = document.createElement('style'); document.head.appendChild(bgStyleEl); }
      var mut = C.ink === '#1b1b1f' ? 'rgba(27,27,31,.62)' : 'rgba(241,236,227,.7)';
      bgStyleEl.textContent += '[data-bgk="' + key + '"]{' + (C.color ? 'background-color:' + C.color + '!important;' : '') + 'background-image:' + (C.image || 'none') + '!important;background-size:' + (C.size || 'auto') + '!important' +
        (C.color ? ';--ink:' + C.ink + ';--muted:' + mut + ';color:' + C.ink : '') + '}\n';
      return (BGKP[pk] = ' data-bgk="' + key + '"');
    } catch (e) { return ''; }
  }
  function card(n, extra, where, later) { // later: only the place of the page picture; the list draws it (drawPics)
    var inner = '';
    if (n.pinned) inner += '<span class="pin">' + icon('pin-fill') + '</span>';
    if (n.title) inner += '<h3>' + esc(n.title) + '</h3>';
    if (where) inner += '<div class="where">' + esc(where) + '</div>';
    if (extra) inner += extra;
    else {
      var vb0 = later ? picBox(n) : '', zs = pzGet(n.id);
      var mini = later ? (vb0 ? '<svg class="mini-page off" style="aspect-ratio:' + vb0.split(' ').slice(2).join('/') + '" viewBox="' + vb0 + '" preserveAspectRatio="xMidYMin meet"></svg>' : '') : N.hasInk(n) ? pagePreview(n) : '';
      if (mini && zs.vb) mini = mini.replace(/viewBox="([^"]*)"/, function (m0, v0) { return 'data-vb0="' + v0 + '" viewBox="' + zs.vb + '"'; }); // kept as you enlarged it (3.24.1)
      if (mini) inner += mini;
      else if (n.body) { var pv = preview(n); if (zs.fs) pv = pv.replace('<div class="prev', '<div data-fs="' + zs.fs + '" style="font-size:' + zs.fs + 'px" class="prev'); inner += pv; }
    }
    var foot = (n.labels || []).map(function (l) { return '<span class="chip">' + esc(l) + '</span>'; });
    if (n.conflict) foot.push('<span class="flag">Changed elsewhere</span>');
    if (foot.length) inner += '<div class="foot">' + foot.join('') + '</div>';
    return '<article class="' + cardClass(n) + '" tabindex="0" data-id="' + esc(n.id) + '"' + (extra ? '' : cardBg(n)) + '>' + (inner || '<p class="where">Empty note</p>') + '</article>';
  }
  // ---------- The list keeps its cards (3.78, #285, #286) ----------
  // Going back from a note, opening a folder, every sync and the start of the app made up to 300 cards again from nothing,
  // with every drawing on them: up to 2.2 s with the screen frozen on a phone with 5,431 notes. Now a card is kept and used
  // again until something it shows has changed, and the page pictures are drawn after the list is on the screen, a few
  // milliseconds at a time: those near the screen first, the rest when the phone is idle. The place of each picture is
  // known before it is drawn, so nothing jumps.
  var CARDS = new Map(); // note id -> { el, n, sig, body, svg, key: the page it should show, pic: the page it shows }
  // Where each page picture lies (its viewBox), kept on this device, so that a drawing needn't be read to leave room for it.
  var PBOX = {}, pboxT = 0;
  try { PBOX = JSON.parse(localStorage.getItem('qn-pbox') || '{}') || {}; } catch (e) {}
  function pboxSave() {
    pboxT = 0; Object.keys(PBOX).forEach(function (id) { if (!notes[id]) delete PBOX[id]; });
    try { localStorage.setItem('qn-pbox', JSON.stringify(PBOX)); } catch (e) {}
  }
  function picKey(n) { return n.updated + '|' + (n.v || 0); }
  function picBox(n) { // '' when the note has no page picture
    var k = picKey(n), c = PBOX[n.id];
    if (c && c[0] === k) return c[1];
    if (!N.hasInk(n)) { delete PBOX[n.id]; return ''; }
    var p = pageBox(n), vb = p ? p.vb : '';
    PBOX[n.id] = [k, vb]; if (!pboxT) pboxT = setTimeout(pboxSave, 1500);
    return vb;
  }
  function cardClass(n) { return 'card' + (S.pick && S.pick.ids[n.id] ? ' picked' : '') + ((PREF.voiceNew || []).indexOf(n.id) > -1 ? ' voice-new' : ''); }
  function cardEls(list, whereOf) {
    var make = [], out = list.map(function (n) {
      var zs = pzGet(n.id), where = whereOf(n), c = CARDS.get(n.id);
      var sig = [n.v, n.updated, n.title, n.pinned ? 1 : 0, n.conflict ? 1 : 0, where, cardBg(n), zs.vb || '', zs.fs || '', (n.labels || []).join('\u0001')].join('\u0002');
      if (c && c.n === n && c.sig === sig && c.body === n.body && !c.el.querySelector('img.pending')) { c.el.className = cardClass(n); return c; }
      c = { n: n, sig: sig, body: n.body, where: where, old: c, el: null, svg: null, key: '', pic: '' };
      make.push(c); return c;
    });
    if (make.length) {
      var t = document.createElement('template');
      t.innerHTML = make.map(function (c) { return card(c.n, null, c.where, true); }).join('');
      var els = Array.prototype.slice.call(t.content.children);
      make.forEach(function (c, i) {
        c.el = els[i]; c.svg = c.el.querySelector(':scope > .mini-page');
        if (c.svg) {
          c.key = picKey(c.n);
          var o = c.old; // the picture it had stays until the new one is drawn, or for good if the page is the same
          if (o && o.svg && o.pic) { while (o.svg.firstChild) c.svg.appendChild(o.svg.firstChild); if (o.n === c.n) c.pic = o.pic; }
        }
        delete c.old; CARDS.set(c.n.id, c);
      });
    }
    return out;
  }
  function fillGrid(box, list, whereOf, more) {
    var cs = cardEls(list, whereOf), keep = new Set(cs.map(function (c) { return c.el; })), k = box.firstChild, nx;
    while (k) { nx = k.nextSibling; if (!keep.has(k)) box.removeChild(k); k = nx; }
    k = box.firstChild;
    cs.forEach(function (c) { if (c.el === k) k = k.nextSibling; else box.insertBefore(c.el, k); });
    if (more) box.insertAdjacentHTML('beforeend', more);
    return cs;
  }
  // Drawing the pictures still missing. Never while a note is open; going back to the list carries on.
  var picWant = [], picNear = new Set(), picOn = false;
  var picObs = window.IntersectionObserver ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) picNear.add(e.target); else picNear.delete(e.target); });
    if (picNear.size) picSoon(true);
  }, { rootMargin: '700px 0px' }) : null;
  function drawPics(cs) {
    if (picObs) picObs.disconnect();
    picNear.clear();
    picWant = cs.filter(function (c) { return c.svg && c.pic !== c.key; });
    if (!picWant.length) return;
    if (picObs) picWant.forEach(function (c) { picObs.observe(c.svg); }); // tells which are near the screen, once the list is drawn
    picSoon(false);
  }
  function picSoon(near) {
    if (picOn && !(near && picOn === 'idle')) return;
    picOn = near || !window.requestIdleCallback ? 'near' : 'idle';
    if (picOn === 'near') requestAnimationFrame(function () { setTimeout(picStep, 0); }); // after a frame: the screen goes first
    else requestIdleCallback(function (d) { if (picOn !== 'idle') return; if (d.timeRemaining() < 6) { picOn = false; picSoon(false); return; } picStep(); });
  }
  function picStep() {
    picOn = false;
    if (S.view !== 'list') return;
    var end = performance.now() + 8, I = window.QNInk;
    while (picWant.length) {
      var i = -1; if (picNear.size) i = picWant.findIndex(function (c) { return picNear.has(c.svg); });
      var c = picWant[i < 0 ? 0 : i];
      if (!c.todo) { c.todo = []; (c.n.ink || []).forEach(function (l) { if (l.vis !== false) c.todo = c.todo.concat(l.items || []); }); c.at = 0; }
      while (c.at < c.todo.length && performance.now() < end) I.warm(c.todo[c.at++]); // the outline of each line, a few at a time
      if (c.at < c.todo.length) break;
      picWant.splice(i < 0 ? 0 : i, 1); picNear.delete(c.svg); if (picObs) picObs.unobserve(c.svg);
      delete c.todo; delete c.at;
      var p = pageBox(c.n), h = p ? pageInner(p) : '';
      c.svg.innerHTML = h;
      c.pic = h.indexOf('stroke-dasharray="6 5"') > -1 ? '-' : c.key; // a file in it has not come yet: drawn again with the next list
      if (performance.now() >= end) break;
    }
    if (picWant.length) picSoon(picNear.size > 0);
  }
  function renderList() {
    var words = S.q.trim();
    $('folderTitle').textContent = S.recent ? 'Recent' : S.folder ? folderName(S.folder) : 'All notes';
    // breadcrumbs
    $('crumbs').innerHTML = S.folder ? '<a data-go="">All notes</a>' + pathOf(S.folder).slice(0, -1).map(function (f) {
      return ' / <a data-go="' + esc(f.id) + '">' + esc(f.name) + '</a>';
    }).join('') : '';
    // labels
    var labels = allLabels();
    if (S.label && labels.indexOf(S.label) < 0) labels.unshift(S.label);
    $('labelChips').innerHTML = labels.length ? labels.map(function (l) {
      return '<button type="button" data-label="' + esc(l) + '" aria-pressed="' + (S.label === l) + '">' + esc(l) + '</button>';
    }).join('') : '';

    var pool = live().filter(function (n) {
      if (S.label && !(n.labels || []).some(function (l) { return l.toLowerCase() === S.label.toLowerCase(); })) return false;
      return true;
    });

    // A label shows its notes from every folder; folder chips (with counts) narrow it down, several at once if you like.
    var labelView = !!S.label && !words;
    if (labelView) {
      var counts = {};
      pool.forEach(function (n) { var f = folderOf(n) || ''; counts[f] = (counts[f] || 0) + 1; });
      S.labelFolders = (S.labelFolders || []).filter(function (id) { return counts[id]; });
      var fids = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || folderName(a).localeCompare(folderName(b)); });
      $('scopeChips').innerHTML = '<button type="button" class="clear" data-lclear="1" aria-label="Show all notes">✕ ' + esc(S.label) + '</button>' +
        '<button type="button" data-lf="" aria-pressed="' + !S.labelFolders.length + '">All folders · ' + pool.length + '</button>' +
        fids.map(function (id) {
          var name = pathOf(id).slice(-2).map(function (f) { return f.name; }).join(' / ') || folderName(id) || 'Notes';
          return '<button type="button" data-lf="' + esc(id) + '" aria-pressed="' + (S.labelFolders.indexOf(id) > -1) + '">' + icon('folder').replace('class="i"', 'class="i" style="width:15px;height:15px;display:inline-block;vertical-align:-2px;margin-right:4px"') + esc(name) + ' · ' + counts[id] + '</button>';
        }).join('') + '<button type="button" data-lrename="1" style="color:var(--accent)">' + icon('label').replace('class="i"', 'class="i" style="width:15px;height:15px;display:inline-block;vertical-align:-2px;margin-right:4px"') + 'Rename label</button>';
      if (S.labelFolders.length) pool = pool.filter(function (n) { return S.labelFolders.indexOf(folderOf(n) || '') > -1; });
    } else $('scopeChips').innerHTML = words && S.folder ? '<button type="button" data-scope="here" aria-pressed="' + !S.scopeAll + '">In ' + esc(folderName(S.folder)) + '</button>' +
      '<button type="button" data-scope="all" aria-pressed="' + S.scopeAll + '">All folders</button>' : '';
    $('folderTitle').textContent = labelView ? S.label : S.recent ? 'Recent' : S.folder ? folderName(S.folder) : 'All notes';
    $('results').classList.toggle('hidden', !words);
    $('browse').classList.toggle('hidden', !!words);
    if (words) {
      if (S.folder && !S.scopeAll) pool = pool.filter(function (n) { return inSubtree(folderOf(n), S.folder); });
      var res = window.QNSearch.run(pool, words);
      $('results').innerHTML = res.length ? res.slice(0, 100).map(function (r) {
        var where = pathOf(folderOf(r.note)).map(function (f) { return f.name; }).join(' / ');
        return card(r.note, (where ? '<div class="where">' + esc(where) + '</div>' : '') + '<div class="snip">' + r.snippet + '</div>');
      }).join('') : '<p class="empty">No notes match “' + esc(words) + '”.' + (S.folder && !S.scopeAll ? ' Try All folders.' : '') + '</p>';
      return;
    }
    var shown = S.folder && !labelView ? pool.filter(function (n) { return folderOf(n) === S.folder; }) : pool;
    var whereOf = function (n) { return labelView || S.recent ? pathOf(folderOf(n)).map(function (f) { return f.name; }).join(' / ') : ''; };
    var lk = new Map(); shown.forEach(function (n) { lk.set(n, listKey(n)); });
    shown.sort(function (a, b) { return lk.get(b) - lk.get(a); });
    var recentNotes = [];
    if (S.recent) { shown = shown.slice().sort(function (a, b) { return recentKey(b) - recentKey(a); }).slice(0, 60); recentNotes = shown; } // (3.61, #229) the notes opened or edited last
    var pinned = S.recent ? [] : shown.filter(function (n) { return n.pinned; }), others = S.recent ? shown : shown.filter(function (n) { return !n.pinned; });
    // (3.46, #211) Opening a folder shows the folders inside it as well as its notes; a folder here opens like any other.
    // (The strip was built before but never shown.) Not at "All notes" (the drawer lists those), not in a label view,
    // and not the folders where the app keeps pictures and fonts.
    var subs = rootId() && S.folder && !S.label ? childrenOf(S.folder).filter(function (f) { return !(S.folder === rootId() && (f.name === 'Attachments' || f.name === 'Fonts')); }) : [];
    // (3.54.1, #213) The strip shows in any folder, so "New folder" is there even before it has folders inside.
    var subOn = !!(rootId() && S.folder && !S.label), recFolders = S.recent ? recentFolders(recentNotes) : [];
    if (S.recent) { subs = recFolders.map(function (id) { return tree()[id]; }).filter(Boolean); subOn = subs.length > 0; }
    $('subfolders').classList.toggle('hidden', !subOn);
    $('subfolders').innerHTML = subOn ? subs.map(function (f) {
      return '<div class="folder" data-folder="' + esc(f.id) + '">' + icon('folder') + '<span>' + esc(f.name) + '</span><small>' + countIn(f.id) + '</small></div>';
    }).join('') + (S.recent ? '' : '<div class="folder" data-newfolder="1" style="color:var(--muted)">' + icon('plus') + '<span>New folder</span></div>') : '';
    var plimit = S.plimit || 100;
    var cs = fillGrid($('pinned'), pinned.slice(0, plimit), whereOf,
      (pinned.length > plimit ? '<div style="column-span:all;text-align:center;padding:12px"><button type="button" id="morePinned">Show more pinned (' + (pinned.length - plimit) + ' left)</button></div>' : ''));
    var mp = $('morePinned'); if (mp) mp.onclick = function (e) { e.stopPropagation(); S.plimit = plimit + 100; renderList(); };
    // Big folders (thousands of Keep notes) show 200 at a time.
    var limit = S.limit || 200;
    cs = cs.concat(fillGrid($('others'), others.slice(0, limit), whereOf,
      (others.length > limit ? '<div style="column-span:all;text-align:center;padding:12px"><button type="button" id="moreBtn">Show more (' + (others.length - limit) + ' left)</button></div>' : '')));
    var mb = $('moreBtn'); if (mb) mb.onclick = function (e) { e.stopPropagation(); S.limit = limit + 200; renderList(); };
    $('pinnedHead').classList.toggle('hidden', !pinned.length);
    $('othersHead').classList.toggle('hidden', !pinned.length || !others.length);
    $('emptyMsg').classList.toggle('hidden', !!shown.length);
    resolveImagesIn($('browse'));
    drawPics(cs);
    if (CARDS.size > 900) CARDS.forEach(function (c, id) { if (!c.el.isConnected) CARDS.delete(id); });
    $('emptyMsg').textContent = S.recent ? 'Nothing opened or edited yet.' : S.label ? 'No notes with this label here.' : S.folder ? 'No notes in this folder yet. Tap + to write one here.' : 'No notes yet. Tap + to write one.';
  }
  $('crumbs').addEventListener('click', function (e) { var a = e.target.closest('[data-go]'); if (a) goFolder(a.dataset.go || null); });
  $('labelChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-label]'); if (!b) return;
    if (S.label === b.dataset.label) history.back(); else goLabel(b.dataset.label);
  });
  $('scopeChips').addEventListener('click', function (e) {
    var b = e.target.closest('[data-scope]'); if (b) { S.scopeAll = b.dataset.scope === 'all'; renderList(); return; }
    var lf = e.target.closest('[data-lf]');
    if (lf) {
      var id = lf.dataset.lf, sel = S.labelFolders || [];
      if (!id) S.labelFolders = [];
      else S.labelFolders = sel.indexOf(id) > -1 ? sel.filter(function (x) { return x !== id; }) : sel.concat([id]);
      renderList(); return;
    }
    if (e.target.closest('[data-lrename]')) renameLabelSheet(S.label);
    if (e.target.closest('[data-lclear]')) { if (history.state && history.state.l) history.back(); else nav(null, null, 'replace'); }
  });
  // Renaming a label changes it on every note that has it (and merges it into another label of that name).
  function renameLabelSheet(old) {
    var count = live().filter(function (n) { return (n.labels || []).some(function (l) { return l.toLowerCase() === old.toLowerCase(); }); }).length;
    openSheet('<form><h2>Rename label</h2><p>Changes “' + esc(old) + '” on ' + count + ' note' + (count === 1 ? '' : 's') + '. Using the name of another label merges the two.</p>' +
      '<input type="text" name="nl" value="' + esc(old) + '" autocapitalize="none" required maxlength="60"><div class="err"></div>' +
      '<div class="row"><button class="primary" type="submit">Rename</button><button type="button" data-act="close">Cancel</button></div></form>', null, function (e) {
      var nl = e.target.nl.value.replace(/[,#]/g, ' ').trim().replace(/\s+/g, ' ');
      if (!nl) return sheetError('Type a name.');
      if (nl === old) return closeSheet();
      var existing = allLabels().filter(function (x) { return x.toLowerCase() === nl.toLowerCase() && x.toLowerCase() !== old.toLowerCase(); })[0];
      if (existing) nl = existing;
      var changedN = 0;
      Object.keys(notes).forEach(function (k) {
        var n = notes[k];
        if (n.deleted || !(n.labels || []).some(function (l) { return l.toLowerCase() === old.toLowerCase(); })) return;
        var out = [];
        n.labels.forEach(function (l) { var v = l.toLowerCase() === old.toLowerCase() ? nl : l; if (!out.some(function (x) { return x.toLowerCase() === v.toLowerCase(); })) out.push(v); });
        n.labels = out; n.dirty = true; n.v = (n.v || 0) + 1; store.put(n); changedN++; // the note's date stays as it was
      });
      if (S.label === old) { S.label = nl; try { history.replaceState(navState(), ''); } catch (x) {} }
      closeSheet(); renderList(); renderStatus(); sync.schedule(2500);
      if (!$('drawer').classList.contains('hidden')) renderTree();
      toast('Renamed on ' + changedN + ' note' + (changedN === 1 ? '' : 's'));
    });
  }
  $('subfolders').addEventListener('click', function (e) {
    var f = e.target.closest('[data-folder]');
    if (f) return goFolder(f.dataset.folder);
    if (e.target.closest('[data-newfolder]')) newFolderSheet(S.folder || rootId());
  });
  // ---------- Moving around: every step is a step in the back button's history ----------
  // (3.61, #229) Recent: when notes and folders were last opened, on this device only (a note edited anywhere counts by its own date).
  var RECENT = (function () { try { return JSON.parse(localStorage.getItem('qn-recent') || '{}') || {}; } catch (e) { return {}; } })(), recentT = 0;
  function recentSave() {
    var ks = Object.keys(RECENT);
    if (ks.length > 160) ks.sort(function (a, b) { return RECENT[b] - RECENT[a]; }).slice(120).forEach(function (k) { delete RECENT[k]; });
    try { localStorage.setItem('qn-recent', JSON.stringify(RECENT)); } catch (e) {}
  }
  function recentMark(key) { if (!key) return; RECENT[key] = Date.now(); clearTimeout(recentT); recentT = setTimeout(recentSave, 800); }
  function recentKey(n) { return Math.max(RECENT['n:' + n.id] || 0, Date.parse(n.updated) || 0); }
  function recentFolders(recentNotes) { // folders opened lately, then the folders the recent notes are in
    var out = [], seen = {};
    function add(id) { var f = id && tree()[id]; if (!f || seen[id] || id === rootId() || (f.parentId === rootId() && (f.name === 'Attachments' || f.name === 'Fonts'))) return; seen[id] = 1; out.push(id); }
    Object.keys(RECENT).filter(function (k) { return k.indexOf('f:') === 0; }).sort(function (a, b) { return RECENT[b] - RECENT[a]; }).forEach(function (k) { add(k.slice(2)); });
    recentNotes.forEach(function (n) { add(folderOf(n)); });
    return out.slice(0, 8);
  }
  function navState() { return { v: 'list', f: S.folder || null, l: S.label || null, r: S.recent ? 1 : 0 }; }
  function nav(f, l, how, recent) { // how: 'push' (a new step), 'replace' (this step), or nothing (the back button already moved)
    S.limit = 200; S.folder = f || null; S.label = l || null; S.recent = !!recent && !f && !l; S.labelFolders = []; $('q').value = ''; S.q = '';
    if (S.folder && !S.label) recentMark('f:' + S.folder);
    if (!S.label) { PREF.lastFolder = S.folder || ''; savePref(); }
    try { if (how === 'push') history.pushState(navState(), ''); else if (how === 'replace') history.replaceState(navState(), ''); } catch (e) {}
    renderList(); window.scrollTo(0, 0);
  }
  function goFolder(id) { if ((id || null) === S.folder && !S.label && !S.recent) return renderList(); nav(id, null, 'push'); }
  function goLabel(l) { if (l === S.label) return; nav(null, l, 'push'); }
  function validFolder(id) { return id && (tree()[id] || id === rootId()) ? id : null; }
  function defaultFolder() { return validFolder(PREF.defaultFolder); }
  function startFolder() {
    if (PREF.start === 'default') return defaultFolder();
    if (PREF.start === 'last') return validFolder(PREF.lastFolder);
    if (PREF.start === 'lastnote') return validFolder(PREF.lastNoteFolder);
    return null;
  }

  function tickTask(n, idx) {
    var count = 0;
    N.readingOrder(n.boxes).some(function (b) {
      var lines = b.md.split('\n'), hit = false;
      for (var i = 0; i < lines.length; i++) {
        var m = TASK.exec(lines[i]);
        if (!m) continue;
        if (count++ === idx) { lines[i] = lines[i].replace(/\[( |x|X)\]/, m[1] === ' ' ? '[x]' : '[ ]'); hit = true; break; }
      }
      if (hit) b.md = lines.join('\n');
      if (hit && b.ld) n.boxes.forEach(function (q) { if (q.ld === b.ld) q.md = b.md; }); // (3.101, #362) its linked duplicates too
      return hit;
    });
    touchNote(n);
  }
  function onCards(e) {
    var c = e.target.closest('.card');
    if (!c) return;
    var n = notes[c.dataset.id];
    if (!n) return;
    if (Date.now() - (S.heldAt || 0) < 600) return; // the end of a hold
    if (e.target.classList.contains('tk')) return; // (#273) the wider touch area of a tick box: the box's own click follows
    if (S.pick) { e.preventDefault(); togglePick(c); return; }
    var tick = e.target.closest('input[data-tick]');
    if (tick) { tickTask(n, +tick.dataset.tick); setTimeout(renderList, 200); return; }
    var link = e.target.closest('a');
    if (link && isLocalRef(link.getAttribute('href'))) { // a file from Drive, e.g. a Keep voice recording
      e.preventDefault();
      var w = window.open('', '_blank');
      attachmentUrl(refName(link.getAttribute('href'))).then(function (u) { if (u && w) w.location = u; else { if (w) w.close(); toast('That file isn\'t in Drive yet, or you are offline.'); } });
      return;
    }
    if (e.target.closest('input, a')) return;
    if (S.q.trim()) window.QNSearch.remember(S.q);
    openNote(n);
  }
  // A note's place in the list: where it was dragged to, or else when it was last changed (newest first).
  function listKey(n) { return n.order != null ? n.order : (Date.parse(n.updated) || 0); }
  // A change to a note that is not open (pin, place, labels…): kept and sent to Drive, without changing its date.
  function touchQuiet(n) { n.dirty = true; n.v = (n.v || 0) + 1; n.body = N.bodyOf(n); store.put(n); sync.schedule(6000); renderStatus(); }

  // ---------- Several notes at once (like Keep): hold a note to pick it, tap others; hold and drag to move it ----------
  function togglePick(c) {
    var id = c.dataset.id, P = S.pick || (S.pick = { ids: {}, order: [] });
    if (P.ids[id]) { delete P.ids[id]; P.order = P.order.filter(function (x) { return x !== id; }); }
    else { P.ids[id] = 1; P.order.push(id); }
    c.classList.toggle('picked', !!P.ids[id]);
    showPickBar();
  }
  function showPickBar() {
    var n = S.pick ? S.pick.order.length : 0;
    if (S.pick && !n) S.pick = null;
    $('pickBar').classList.toggle('hidden', !S.pick); $('newFab').classList.toggle('hidden', !!S.pick); if (S.pick) newMenu(false);
    $('listView').classList.toggle('picking', !!S.pick);
    if (!S.pick) { Array.prototype.forEach.call(document.querySelectorAll('.card.picked'), function (c) { c.classList.remove('picked'); }); return; }
    $('pickCount').textContent = n + (n === 1 ? ' note' : ' notes');
    $('pickBar').querySelector('[data-pk=combine]').disabled = n < 2;
    var allPinned = S.pick.order.every(function (id) { return notes[id] && notes[id].pinned; });
    $('pickBar').querySelector('[data-pk=pin]').title = allPinned ? 'Unpin' : 'Pin'; $('pickBar').querySelector('[data-pk=pin]').setAttribute('aria-label', allPinned ? 'Unpin' : 'Pin');
    $('pickBar').querySelector('[data-pk=pin]').setAttribute('aria-pressed', allPinned);
  }
  function endPick() { S.pick = null; showPickBar(); }
  (function () {
    var hold = null, drag = null;
    ['pinned', 'others', 'results'].forEach(function (id) {
      $(id).addEventListener('pointerdown', function (e) {
        var c = e.target.closest('.card'); if (!c || e.button > 0 || e.target.closest('input, a')) return;
        hold = { c: c, x: e.clientX, y: e.clientY, held: false, t: setTimeout(function () {
          if (!hold) return;
          hold.held = true; S.heldAt = Date.now();
          if (!(S.pick && S.pick.ids[hold.c.dataset.id])) togglePick(hold.c);
          if (navigator.vibrate) navigator.vibrate(12);
        }, 480) };
      });
      $(id).addEventListener('contextmenu', function (e) { if (e.target.closest('.card')) e.preventDefault(); });
    });
    // After the hold, moving drags the note to a new place (in the list it is in: pinned, or the others).
    function startDrag(e) {
      var c = hold.c, r = c.getBoundingClientRect(), list = c.parentNode;
      if (list.id === 'results') return false; // search results keep their own order
      var ghost = c.cloneNode(true);
      ghost.classList.add('card-ghost');
      ghost.style.width = r.width + 'px'; ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px';
      document.body.appendChild(ghost);
      c.classList.add('card-hole');
      drag = { c: c, ghost: ghost, list: list, dx: e.clientX - r.left, dy: e.clientY - r.top };
      return true;
    }
    function moveDrag(e) {
      var d = drag;
      d.ghost.style.left = (e.clientX - d.dx) + 'px'; d.ghost.style.top = (e.clientY - d.dy) + 'px';
      var under = document.elementFromPoint(e.clientX, e.clientY), t = under && under.closest('.card');
      if (t && t !== d.c && t.parentNode === d.list) {
        var tr = t.getBoundingClientRect(), after = e.clientY > tr.top + tr.height / 2;
        if (after) { if (t.nextSibling !== d.c) d.list.insertBefore(d.c, t.nextSibling); }
        else if (t.previousSibling !== d.c) d.list.insertBefore(d.c, t);
      }
      // near the top or bottom of the screen: scroll the list
      var sc = $('listView').querySelector('main') || document.scrollingElement, H = window.innerHeight;
      if (e.clientY < 90) sc.scrollTop -= 12; else if (e.clientY > H - 90) sc.scrollTop += 12;
    }
    function endDrag() {
      var d = drag; drag = null;
      d.ghost.remove(); d.c.classList.remove('card-hole');
      var n = notes[d.c.dataset.id]; if (!n) return;
      var prev = d.c.previousElementSibling, next = d.c.nextElementSibling;
      var kp = prev && prev.classList.contains('card') && notes[prev.dataset.id] ? listKey(notes[prev.dataset.id]) : null;
      var kn = next && next.classList.contains('card') && notes[next.dataset.id] ? listKey(notes[next.dataset.id]) : null;
      var k = kp != null && kn != null ? (kp + kn) / 2 : kp != null ? kp - 60000 : kn != null ? kn + 60000 : listKey(n);
      if (k !== listKey(n)) { n.order = Math.round(k * 1000) / 1000; touchQuiet(n); }
      S.heldAt = Date.now(); endPick(); renderList();
    }
    document.addEventListener('pointermove', function (e) {
      if (drag) { e.preventDefault(); moveDrag(e); return; }
      if (!hold) return;
      var far = Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10;
      if (!far) return;
      if (hold.held && startDrag(e)) { clearTimeout(hold.t); hold = null; moveDrag(e); return; }
      clearTimeout(hold.t); hold = null; // it was a scroll
    }, { passive: false });
    // Once a note is held, a finger moving it must not scroll the page.
    document.addEventListener('touchmove', function (e) { if (drag || (hold && hold.held)) e.preventDefault(); }, { passive: false });
    var up = function () { if (drag) endDrag(); if (hold) { clearTimeout(hold.t); hold = null; } };
    document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
  })();
  $('pickBar').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var picked = S.pick ? S.pick.order.map(function (id) { return notes[id]; }).filter(Boolean) : [];
    if (b.dataset.pk === 'cancel') return endPick();
    if (b.dataset.pk === 'pin') {
      var pinAll = !picked.every(function (n) { return n.pinned; });
      picked.forEach(function (n) { if (!!n.pinned !== pinAll) { n.pinned = pinAll; touchQuiet(n); } });
      endPick(); renderList(); toast(pinAll ? (picked.length === 1 ? 'Pinned' : picked.length + ' notes pinned') : 'Unpinned'); return;
    }
    if (b.dataset.pk === 'labels') { endPick(); if (picked.length > 1) labelsSheetMany(picked); else if (picked[0]) { labelsSheet(picked[0]); S.sheetDone = renderList; } return; }
    if (b.dataset.pk === 'move') {
      endPick();
      return pickFolder(picked.length === 1 ? 'Move note to…' : 'Move ' + picked.length + ' notes to…', folderOf(picked[0]), function (target) {
        picked.forEach(function (n) {
          if (target === folderOf(n)) return;
          if (n.fileId && !n.moveFrom) n.moveFrom = n.folderId;
          n.folderId = target; touchQuiet(n);
        });
        closeSheet(); renderList(); toast('Moved to ' + folderName(target));
      }, null, true);
    }
    if (b.dataset.pk === 'delete') {
      endPick(); picked.forEach(trashNote); renderList();
      toast(picked.length === 1 ? 'Note deleted' : picked.length + ' notes deleted', 'Undo', function () { picked.forEach(function (n) { untrash(n); }); renderList(); }, 7000);
      return;
    }
    if (b.dataset.pk === 'dup') { picked.forEach(function (n) { saveNew(copyOf(n, (n.title || 'Note') + ' (copy)')); }); endPick(); renderList(); toast(picked.length === 1 ? 'Copy made' : picked.length + ' copies made'); return; }
    if (b.dataset.pk === 'combine' && picked.length > 1) { endPick(); combineNotes(picked); }
  });

  // A note's copy, with its own id and no Drive file yet.
  function copyOf(n, title) {
    var c = JSON.parse(JSON.stringify(n));
    c.id = N.uuid(); c.title = title; c.fileId = null; c.md5 = null; c.fileName = null; c.moveFrom = null; c.conflict = null;
    c.created = c.updated = new Date().toISOString(); c.v = 0; c.deleted = false; c.isDraft = true;
    return c;
  }
  // A note made here (not typed): it is kept and goes to Drive like any other.
  function saveNew(c) {
    delete c.isDraft;
    c.updated = new Date().toISOString(); c.dirty = true; c.v = (c.v || 0) + 1; c.body = N.bodyOf(c);
    notes[c.id] = c; store.put(c); sync.schedule(8000); renderStatus();
    return c;
  }
  function trashNote(n) { // like Delete, without leaving the screen; Undo brings it back
    if (!n.fileId) { delete notes[n.id]; store.del(n.id); return; }
    n.deleted = true; n.dirty = true; n.v++; store.put(n); sync.schedule(7000);
  }
  function untrash(n) { n.deleted = false; n.dirty = true; n.v++; notes[n.id] = n; store.put(n); }
  // How far right a note's content reaches (text boxes without a set width count as a usual column).
  function rightEdge(n) {
    var r = 0;
    (n.boxes || []).forEach(function (b) { if (b.md && b.md.trim() || b !== n.boxes[0]) r = Math.max(r, b.x + (b.w || 720)); });
    var ib = n.ink && window.QNInk.hasInk(n.ink) ? window.QNInk.boundsOf(n.ink) : null;
    if (ib) r = Math.max(r, ib.x + ib.w);
    return r;
  }
  // Put another note's text and drawings into `into`, moved by dx, dy; its layers come along on top, under its own name.
  function mergeInto(into, src, dx, dy, label) {
    var ink = JSON.parse(JSON.stringify(window.QNInk.hasInk(src.ink) ? src.ink : []));
    var ids = window.QNInk.freshIds(ink);
    window.QNInk.shiftAll(ink, dx, dy);
    ink.forEach(function (l, i) { if (label) l.name = label + ' · ' + l.name; if (i === 0) l.clip = false; if (l.gid) l.gname = (label ? label + ' · ' : '') + (l.gname || 'Group'); });
    var srcBottom = src.ink && src.ink[0] ? src.ink[0].id : null;
    if (!into.ink || !window.QNInk.hasInk(into.ink)) {
      into.ink = ink.length ? ink : into.ink;
    } else into.ink = into.ink.concat(ink);
    var intoBottom = into.ink && into.ink[0] ? into.ink[0].id : null;
    (src.boxes || []).forEach(function (b, i) {
      if (!b.md || !b.md.trim()) return;
      var c = JSON.parse(JSON.stringify(b));
      c.id = 'b' + N.shortId(); c.x = Math.max(0, b.x + dx); c.y = Math.max(0, b.y + dy);
      if (i === 0 && !c.w) c.w = 720;
      var lid = b.l ? ids.layers[b.l] : srcBottom ? ids.layers[srcBottom] : null;
      if (lid && lid !== intoBottom) c.l = lid; else delete c.l;
      if (c.g) c.g = ids.groups[c.g] || c.g;
      into.boxes.push(c);
    });
  }
  function combineNotes(list) {
    if (S.canvas) S.canvas.flush();
    var first = list[0], c = copyOf(first, first.title || 'Combined note');
    c.labels = []; list.forEach(function (n) { (n.labels || []).forEach(function (l) { if (c.labels.indexOf(l) < 0) c.labels.push(l); }); });
    c.ink = JSON.parse(JSON.stringify(first.ink || [])); c.boxes = JSON.parse(JSON.stringify(first.boxes || []));
    if (window.QNInk.hasInk(c.ink)) window.QNInk.freshIds(c.ink).layers && (function () {
      // the first note's boxes point at its layers by id: keep them pointing at the renamed ones
      var old = (first.ink || []).map(function (l) { return l.id; });
      c.boxes.forEach(function (b) { if (b.l) { var i = old.indexOf(b.l); b.l = i > -1 && c.ink[i] ? c.ink[i].id : undefined; if (!b.l) delete b.l; } });
    })();
    list.slice(1).forEach(function (n) {
      var dx = rightEdge(c) + 160;
      if (n.title) { // its title comes along as a heading at the top of its text
        n = JSON.parse(JSON.stringify(n));
        var b0 = n.boxes[0]; b0.md = '## ' + n.title + (b0.md && b0.md.trim() ? '\n\n' + b0.md : '');
      }
      mergeInto(c, n, dx, 0, n.title || 'Note');
    });
    saveNew(c);
    list.forEach(trashNote);
    renderList();
    toast('Combined ' + list.length + ' notes into one', 'Undo', function () {
      list.forEach(untrash); trashNote(c); renderList();
    }, 8000);
  }
  // From a selection in a note: a new note with a copy of it (or with it, when it is extracted).
  function toNewNote(d, move) {
    if (!S.cur) return false;
    var c = newDraft('', '');
    c.folderId = S.cur.folderId; c.labels = (S.cur.labels || []).slice();
    c.title = (S.cur.title ? S.cur.title + ' (part)' : '');
    var dx = -(d.box ? d.box.x : 0), dy = -(d.box ? d.box.y : 0) + 56;
    var src = { ink: d.ink, boxes: [{ id: 'bX', x: 0, y: 0, md: '' }].concat(d.boxes.map(function (b) { b = JSON.parse(JSON.stringify(b)); if (!b.w) b.w = 720; return b; })) };
    mergeInto(c, src, dx, dy, '');
    saveNew(c); renderStatus();
    toast(move ? 'Moved into a new note' : 'Copied into a new note', 'Open', function () { if (S.canvas) S.canvas.flush(); openNote(notes[c.id]); }, 7000);
    return true;
  }
  ['pinned', 'others', 'results'].forEach(function (id) {
    $(id).addEventListener('click', onCards);
    $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.classList.contains('card')) e.target.click(); });
  });

  // ---------- Search box ----------
  function renderRecent() {
    var list = window.QNSearch.recent();
    var show = !$('q').value && document.activeElement === $('q') && list.length;
    $('recent').classList.toggle('hidden', !show);
    $('recent').innerHTML = show ? list.map(function (r) {
      return '<div data-r="' + esc(r) + '"><span>' + esc(r) + '</span><button type="button" data-forget="' + esc(r) + '" aria-label="Remove">×</button></div>';
    }).join('') : '';
  }
  $('q').addEventListener('input', function () { S.q = this.value; renderList(); renderRecent(); });
  $('q').addEventListener('focus', renderRecent);
  // (3.83.1) A tap in a number box picks the whole number, so what is typed replaces it (before, digits went in among the old ones: 91046 for 104).
  (function () {
    var fresh = null;
    function isNum(t) { return t && t.tagName === 'INPUT' && t.type === 'number'; }
    function pick(t) { try { t.select(); } catch (e) {} }
    document.addEventListener('pointerdown', function (e) { fresh = isNum(e.target) && document.activeElement !== e.target ? e.target : null; }, true);
    document.addEventListener('focusin', function (e) { if (isNum(e.target)) { pick(e.target); setTimeout(function () { if (document.activeElement === e.target && fresh === e.target) pick(e.target); }, 30); } });
    document.addEventListener('mouseup', function (e) { if (fresh && e.target === fresh) { e.preventDefault(); pick(fresh); fresh = null; } }, true);
    document.addEventListener('touchend', function (e) { if (fresh && e.target === fresh) { pick(fresh); setTimeout(function () { pick(fresh); fresh = null; }, 30); } }, true);
  })();
  $('q').addEventListener('blur', function () { setTimeout(function () { $('recent').classList.add('hidden'); }, 200); if (S.q.trim()) window.QNSearch.remember(S.q); });
  $('q').addEventListener('keydown', function (e) { if (e.key === 'Enter') { window.QNSearch.remember(S.q); this.blur(); } });
  $('recent').addEventListener('pointerdown', function (e) { e.preventDefault(); });
  $('recent').addEventListener('click', function (e) {
    var f = e.target.closest('[data-forget]');
    if (f) { window.QNSearch.forget(f.dataset.forget); renderRecent(); return; }
    var r = e.target.closest('[data-r]');
    if (r) { $('q').value = S.q = r.dataset.r; renderList(); $('q').blur(); }
  });

  // ---------- Folders drawer ----------
  function renderTree() {
    var root = rootId();
    var html = '<div class="tree-row' + (S.recent ? ' on' : '') + '"><span class="tw"></span><div class="nm" data-open="@recent">' + icon('history') + '<span>Recent</span></div></div>' + // (3.61, #229)
      '<div class="tree-row' + (!S.folder && !S.recent ? ' on' : '') + '"><span class="tw"></span><div class="nm" data-open="">' + icon('notes') + '<span>All notes</span><small>' + live().length + '</small></div></div>';
    function rows(parent, depth) {
      childrenOf(parent).forEach(function (f) {
        if (parent === root && (f.name === 'Attachments' || f.name === 'Fonts')) return; // where the app keeps pictures and fonts; not notes folders
        var kids = childrenOf(f.id).length, open = !!S.expanded[f.id];
        html += '<div class="tree-row' + (S.folder === f.id ? ' on' : '') + '" style="padding-left:' + depth * 16 + 'px">' +
          (kids ? '<button class="tw" type="button" data-tw="' + esc(f.id) + '" aria-label="' + (open ? 'Collapse' : 'Expand') + '">' + icon(open ? 'chevd' : 'chev') + '</button>' : '<span class="tw"></span>') +
          '<div class="nm" data-open="' + esc(f.id) + '">' + icon('folder') + '<span>' + esc(f.name) + '</span>' + (defaultFolder() === f.id ? '<em class="dflt">default</em>' : '') + '<small>' + countIn(f.id) + '</small></div>' +
          '<button class="more" type="button" data-fmore="' + esc(f.id) + '" aria-label="Folder options">' + icon('more') + '</button></div>';
        if (kids && open) rows(f.id, depth + 1);
      });
    }
    if (root) rows(root, 0);
    // Feedback saved before 3.5.1 went to a folder called "Bug reports": give it its new name, once.
    if (root && !S.fbRenamed && navigator.onLine && Drive.signedIn()) {
      var kidsOfRoot = childrenOf(root), oldF = kidsOfRoot.filter(function (f) { return f.name === 'Bug reports'; })[0];
      if (oldF && !kidsOfRoot.some(function (f) { return f.name === 'Feedback'; })) {
        S.fbRenamed = true;
        sync.renameFolder(oldF.id, 'Feedback').then(function () { renderTree(); }, function () { S.fbRenamed = false; });
      } else S.fbRenamed = true;
    }
    else html += '<p class="where" style="padding:8px">Folders appear after the first sync with Google Drive.</p>';
    $('tree').innerHTML = html;
    var labels = allLabels(), lopen = !!PREF.labelsOpen;
    $('labelsHead').innerHTML = icon(lopen ? 'chevd' : 'chev') + '<span>Labels</span><small>' + labels.length + '</small>';
    $('labelsHead').setAttribute('aria-expanded', lopen);
    $('labelTree').classList.toggle('hidden', !lopen);
    var lcount = {}; if (lopen) live().forEach(function (x) { var seen = {}; (x.labels || []).forEach(function (y) { var k = y.toLowerCase(); if (!seen[k]) { seen[k] = 1; lcount[k] = (lcount[k] || 0) + 1; } }); });
    $('labelTree').innerHTML = labels.length ? labels.map(function (l) {
      var n = lcount[l.toLowerCase()] || 0;
      return '<div class="tree-row' + (S.label === l ? ' on' : '') + '"><span class="tw"></span><div class="nm" data-label="' + esc(l) + '">' + icon('label') + '<span>' + esc(l) + '</span><small>' + n + '</small></div>' +
        '<button class="more" type="button" data-lmore="' + esc(l) + '" aria-label="Rename label">' + icon('more') + '</button></div>';
    }).join('') : '<p class="where" style="padding:2px 12px">Add labels to a note from its ••• menu.</p>';
    $('addRootFolder').classList.toggle('hidden', !root);
  }
  function openDrawer() {
    renderTree();
    $('drawer').classList.remove('hidden'); $('drawerBack').classList.remove('hidden');
    try { history.pushState({ v: 'drawer' }, ''); } catch (e) {}
  }
  function closeDrawer(fromPop) {
    if ($('drawer').classList.contains('hidden')) return;
    $('drawer').classList.add('hidden'); $('drawerBack').classList.add('hidden');
    if (!fromPop && history.state && history.state.v === 'drawer') history.back();
  }
  $('drawerBtn').onclick = openDrawer;
  $('drawerBack').onclick = function () { closeDrawer(); };
  $('tree').addEventListener('click', function (e) {
    var tw = e.target.closest('[data-tw]');
    if (tw) { S.expanded[tw.dataset.tw] = !S.expanded[tw.dataset.tw]; try { localStorage.setItem('qn-expanded', JSON.stringify(S.expanded)); } catch (x) {} renderTree(); return; }
    var more = e.target.closest('[data-fmore]');
    if (more) { folderSheet(more.dataset.fmore); return; }
    var o = e.target.closest('[data-open]');
    if (o) leaveDrawer(o.dataset.open === '@recent' ? null : o.dataset.open || null, null, o.dataset.open === '@recent');
  });
  $('labelTree').addEventListener('click', function (e) {
    var m = e.target.closest('[data-lmore]');
    if (m) { renameLabelSheet(m.dataset.lmore); return; }
    var l = e.target.closest('[data-label]');
    if (l) leaveDrawer(null, l.dataset.label);
  });
  // Picking a place in the drawer: the drawer's back step becomes the new place, so back returns to where you were.
  function leaveDrawer(f, l, recent) {
    var same = (f || null) === S.folder && (l || null) === S.label && !!recent === !!S.recent;
    closeDrawer(!same);
    if (!same) nav(f, l, 'replace', recent);
  }
  $('addRootFolder').onclick = function () { newFolderSheet(rootId()); };
  $('labelsHead').onclick = function () { PREF.labelsOpen = !PREF.labelsOpen; savePref(); renderTree(); };
  if ($('importBtn')) $('importBtn').onclick = function () {
    closeDrawer();
    setTimeout(importSheet, 250); // after the drawer's history step is undone
  };
  function importSheet() {
    openSheet('<h2>Copy notes in</h2><p>A one-time copy into Serendipity. It is not a sync: Keep, Notion and Obsidian stay as they are, and edits made here stay here. Running a copy again only adds notes that are not here yet.</p>' +
      '<div class="pick"><button type="button" data-act="keep">' + icon('notes') + 'From Google Keep (Takeout export)</button>' +
      '<button type="button" data-act="notion">' + icon('notes') + 'From Notion (Markdown export)</button>' +
      '<button type="button" data-act="vault">' + icon('notes') + 'From Obsidian (a vault folder on this computer)</button></div>' +
      '<div class="row"><button type="button" data-act="close">Close</button></div>',
    function (act) { if (act === 'keep') location.href = 'import.html'; if (act === 'notion') location.href = 'notion.html'; if (act === 'vault') location.href = 'vault.html'; });
  }

  function newFolderSheet(parent) {
    var where = parent && parent !== rootId() ? ' inside ' + folderName(parent) : '';
    openSheet('<form><h2>New folder' + esc(where) + '</h2><input type="text" name="name" placeholder="Folder name" autofocus required maxlength="80">' +
      '<div class="err"></div><div class="row"><button class="primary" type="submit">Create</button><button type="button" data-act="close">Cancel</button></div></form>',
    null, async function (e) {
      var name = e.target.name.value.trim().replace(/[\\/]/g, '-');
      if (!name) return;
      try {
        var id = await sync.createFolder(name, parent);
        closeSheet(); S.expanded[parent] = true; renderTree();
        if (S.view === 'list') { if (!$('drawer').classList.contains('hidden')) renderTree(); renderList(); }
        toast('Folder “' + name + '” created');
        return id;
      } catch (err) { sheetError(err.message); }
    });
  }
  function folderSheet(id) {
    var f = tree()[id];
    if (!f) return;
    openSheet('<h2>' + esc(f.name) + '</h2><p>' + esc(pathOf(id).map(function (x) { return x.name; }).join(' / ')) + '</p>' +
      '<div class="pick"><button type="button" data-act="default">' + (defaultFolder() === id ? 'Default folder ✓ (tap to undo)' : 'Make this the default folder') + '</button>' +
      '<button type="button" data-act="rename">Rename</button><button type="button" data-act="sub">New folder inside</button>' +
      '<button type="button" data-act="move">Move to…</button><button type="button" data-act="del" class="danger">Delete folder</button></div>' +
      '<div class="err"></div><div class="row"><button type="button" data-act="close">Close</button></div>',
    async function (act) {
      if (act === 'default') {
        PREF.defaultFolder = defaultFolder() === id ? '' : id; savePref(); closeSheet(); renderTree();
        toast(PREF.defaultFolder ? '“' + f.name + '” is the default folder: new notes go here' : 'No default folder: new notes go to Inbox');
        return;
      }
      if (act === 'sub') return newFolderSheet(id);
      if (act === 'rename') {
        return openSheet('<form><h2>Rename folder</h2><input type="text" name="name" value="' + esc(f.name) + '" autofocus required maxlength="80">' +
          '<div class="err"></div><div class="row"><button class="primary" type="submit">Rename</button><button type="button" data-act="close">Cancel</button></div></form>',
        null, async function (e) {
          var name = e.target.name.value.trim().replace(/[\\/]/g, '-');
          try { await sync.renameFolder(id, name); closeSheet(); renderTree(); renderList(); } catch (err) { sheetError(err.message); }
        });
      }
      if (act === 'move') {
        return pickFolder('Move “' + f.name + '” to…', f.parentId, async function (target) {
          try { await sync.moveFolder(id, target); closeSheet(); renderTree(); renderList(); toast('Folder moved'); } catch (err) { sheetError(err.message); }
        }, id, true);
      }
      if (act === 'del') {
        try { await sync.deleteFolder(id); closeSheet(); if (S.folder === id) nav(f.parentId === rootId() ? null : f.parentId, null, 'replace'); renderTree(); renderList(); toast('Folder deleted (it is in Drive’s trash)'); }
        catch (err) { sheetError(err.message); }
      }
    });
  }
  // A list of every folder to pick from. `skip` hides a folder and everything inside it.
  function pickFolder(title, current, onPick, skip, allowRoot) {
    var html = '<h2>' + esc(title) + '</h2><div class="pick">';
    if (allowRoot) html += '<button type="button" data-act="pick" data-id="' + esc(rootId()) + '"' + (current === rootId() ? ' aria-pressed="true"' : '') + '>' + icon('folder') + esc(sync.rootName()) + ' (top level)</button>';
    function rows(parent, depth) {
      childrenOf(parent).forEach(function (f) {
        if (f.id === skip) return;
        html += '<button type="button" data-act="pick" data-id="' + esc(f.id) + '" style="padding-left:' + (12 + depth * 18) + 'px"' + (current === f.id ? ' aria-pressed="true"' : '') + '>' + icon('folder') + esc(f.name) + '</button>';
        rows(f.id, depth + 1);
      });
    }
    if (rootId()) rows(rootId(), 0);
    html += '</div><div class="err"></div><div class="row"><button type="button" data-act="newhere">+ New folder</button><button type="button" data-act="close">Cancel</button></div>';
    if (!rootId()) html = '<h2>' + esc(title) + '</h2><p>Folders appear after the first sync with Google Drive. Sign in, then try again.</p><div class="row"><button type="button" data-act="close">Close</button></div>';
    openSheet(html, function (act, b) {
      if (act === 'pick') onPick(b.dataset.id);
      if (act === 'newhere') newFolderSheet(rootId());
    });
  }

  // ---------- A note ----------
  function newDraft(title, md) {
    var now = new Date().toISOString();
    return { id: N.uuid(), title: title || '', boxes: [{ id: 'b0', x: 0, y: 0, w: null, md: md || '' }], ink: [], body: md || '',
      labels: S.label ? [S.label] : [], pinned: false, created: now, updated: now, source: 'notes', extra: [],
      fileId: null, md5: null, fileName: null, folderId: S.folder && S.folder !== rootId() ? S.folder : defaultFolder(), moveFrom: null,
      dirty: false, deleted: false, conflict: null, v: 0, isDraft: true };
  }
  var canvasHooks = {
    toNewNote: toNewNote,
    copyLink: function (b) { copyNoteLink(S.cur, b); },
    pickColour: function (btn, T) { colourPop(btn, T); }, // (3.79)
    shelves: { on: function () { return shOn(); }, fill: function (bar, parts, st) { pkFill(bar, parts, st); }, off: function (keep) { pkOff(keep); }, rail: function () { return pkRail(); }, fit: function (bar, w) { return pkFit(w); }, at: function () { return shIn(PK, function () { return shGet('pick', 'at', 0); }); }, rest: function (bar, T, lane) { pkRest(T, lane); } }, // (3.80)
    newPattern: function () { editStyle('pat', null); }, // (3.37) Select › a picked fill › + New
    change: function (kind) { if (kind === 'typing') return; if (S.cur) touchNote(S.cur); if (kind === 'ink' || kind === 'restore') renderLayers(true); }, // (3.44.6, #175) quick: pictures refresh once the pen rests
    notice: function (t) { toast(t, null, null, 3500); },
    view: function (v) { // (3.44.4, #175) runs on every frame of a pan or pinch: only what really changed is written
      var zt = Math.round(v.z * 100) + '%', zb = $('zoomBtn'), zv = $('zoomVal'); if (zb.textContent !== zt) { zb.textContent = zt; zv.textContent = zt; }
      var turned = Math.abs(Math.atan2(Math.sin(v.r), Math.cos(v.r))) > 0.01, cp = $('compass');
      if (cp.classList.contains('hidden') === turned) cp.classList.toggle('hidden', !turned);
      var ct = 'rotate(' + v.r + 'rad)'; if (cp.firstChild.dataset.tf !== ct) { cp.firstChild.style.transform = ct; cp.firstChild.dataset.tf = ct; }
    },
    gesture: function (g) { toast(g === 'undo' ? 'Undone' : 'Redone', null, null, 900); },
    history: function (u, r) { $('undoBtn').disabled = !u; $('redoBtn').disabled = !r; histSoon(); },
    // (3.77, #263/#264) The Paper tool: a double tap on empty space adds paper, the kind last added (on this visit, else the newest in the note, else Sticky). Nothing is saved for it.
    paperOn: function () { return PREF.tool === 'paper'; },
    paperTap: function (boxes) {
      if (PREF.tool !== 'paper') return null;
      var k = S.paperK; for (var i = boxes.length - 1; i >= 0 && !k; i--) k = boxes[i].st;
      k = k || 'sticky'; return { st: k, sc: k === 'sticky' ? (PREF.stickyC || STICKY_C[0]) : null };
    },
    histTag: function () { return PREF.tool === 'nudge' ? 'nudge:' + (INKOPT.nudge.m || 'nudge') : PREF.tool; }, // (3.51, #141) which tool made a step
    // (3.43, #152) With a drawing tool in hand (pen, curve, eraser, fill, nudge, guide), a text box doesn't take the
    // keyboard: no typing into the page and no text formatting bar. The Text tool, Hand, Lasso and Link still can.
    focus: function (ed) {
      if (!(S.canvas && S.canvas.lineage()) && { pen: 1, curve: 1, vector: 1, erase: 1, nudge: 1, fill: 1, guide: 1, artboard: 1 }[PREF.tool]) { var ae = document.activeElement; if (ae && ae.blur && ae.closest && ae.closest('.ProseMirror')) ae.blur(); return; }
      showFmt(true);
    },
    blur: function () { setTimeout(function left() { var ae = document.activeElement; if (ae && ae.closest && ae.closest('#pop')) { ae.addEventListener('focusout', function () { setTimeout(left, 120); }, { once: true }); return; } /* (3.83.2, A6) typing a size in its card: the card stays; once it is left, look again */ if (!S.canvas || !S.canvas.active() || !ae || !ae.closest || !ae.closest('.ProseMirror')) showFmt(false); tabSel(); }, 120); },
    selection: function (ed) { updateFmt(ed); tabSel(); },
    tabOver: function () { toast('You typed over a sum: it is an ordinary number now. Undo brings the sum back.'); }, // (3.95)
    linkLook: function (l) { PREF.linkE = l.e; PREF.linkK = l.k; PREF.linkL = { c: l.c, s: l.s, w: l.w }; savePref(); },
    boxPicked: function () { if (PREF.tool === 'type' && $('tools').classList.contains('opts') && !S.typing) setTool('type'); }, // (3.83.2, A4) the Text card shows the box just picked
    penSeen: function () {
      PREF.penSeen = true; savePref(); updatePenQuick();
      if (S.penToast || PREF.finger) return; S.penToast = true;
      toast('Pen found: the pen writes, your finger moves the page. To draw with a finger too, choose Pen › Finger › Draws.', null, null, 5000);
    },
    penKnown: function () { return !!PREF.penSeen; },
    finger: function () { return PREF.finger || 'auto'; },
    // (3.45.2, #210) What a stroke does when a key is held or a pen button / the pen's eraser end is used: 'pan', 'erase', 'undo' or nothing.
    penAction: function (ev) {
      if (ev.pointerType === 'touch') return null;
      var k = PREF.padKey == null ? 'space' : PREF.padKey;
      if (k && (k === 'space' ? S.spaceDown : ev[k + 'Key'])) return 'pan';
      if (ev.pointerType !== 'pen') return null;
      var b = ev.buttons, a = (b & 32) || ev.button === 5 ? (PREF.penEraser || 'erase') : (b & 2) ? PREF.penBtn1 : (b & 4) ? PREF.penBtn2 : null;
      return a && a !== 'none' ? a : null;
    },
    head: function () { return $('noteHead'); },
    linkStyle: function () { return Object.assign({}, PREF.linkL, { e: PREF.linkE == null ? '>' : PREF.linkE, k: PREF.linkK || 'curve' }); }, // (3.95) linkL: colour, kind and thickness
    // (3.33, #90) The top buttons and tabs float over the page; the page keeps its title clear of them.
    shake: function () { if (V.on || !$('sheetBack').classList.contains('hidden')) return; if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {} viewOnly(!S.vo); }, // (3.81, #290) not while recording: walking with the phone shakes it too
    topInset: function () { var b = document.querySelector('#topChrome .bar'), t = $('tabBar'); var inRow = t && getComputedStyle(t).position === 'absolute' || tabLay() === 'list' && (innerWidth >= 700 || !pinTabs().length); /* (3.81) no pinned tabs: nothing under the top row */ var w = (PREF.tl || 'rail') === 'ws' && $('tools').querySelector('.tl-wstop'); // (#272) the workspace row floats there too
      return (b ? b.offsetHeight : 0) + (inRow ? 0 : (t && t.offsetHeight ? t.offsetHeight : 38)) + 6 + (w && w.offsetHeight && !mvFree(w) ? w.offsetHeight + 8 : 0); }, // (3.39) tabs in the top row add nothing
    dodge: uiDodge,
    autoTool: function (t) { setTool(t); },
    artboard: function (k, a, b) { // (3.52, #145) the artboard bar's Name
      if (k === 'name') artboardName(a); else if (k === 'size') abCard(b); else if (k === 'bg') colourPop(b, abTarget()); // (3.87)
      else if (PREF.tool === 'artboard' && $('tools').classList.contains('opts')) setTool('artboard'); // another one is picked: the shelf shows its size
    },
    curveInfo: function (st) { // (3.42) the curve being edited: its kind shows in the card and the quick panel (3.67: the Vector tool's too)
      S.curveSt = st;
      if (PREF.tool === 'curve' && st.editing && st.kind) INKOPT.curve.k = st.kind;
      if (PREF.tool !== 'curve' && PREF.tool !== 'vector') return;
      if ($('tools').classList.contains('opts')) setTool(PREF.tool); else updatePenQuick();
    },
    vectorInfo: function (st) { // (3.64) the path being drawn or edited: the Vector card and quick panel follow it
      S.vecSt = st; if (st.want) INKOPT.vector.m = st.want;
      if (PREF.tool !== 'vector') return;
      if ($('tools').classList.contains('opts')) setTool('vector'); else updatePenQuick();
    },
    noteTitle: function () { return (S.cur && S.cur.title) || 'Drawing'; }, // (3.69) SVG out: the file's name
    mirrorInfo: function () { if (S.canvas && { guide: 1, pen: 1, vector: 1 }[PREF.tool] && $('tools').classList.contains('opts')) setTool(PREF.tool); }, // (3.85)
    gradRow: function (g) { return gradRow(g); }, gradTap: function (b, w) { gradTap(b, w); }, look: function (L) { if (L) S.look = L; return S.look || null; }, // (3.87)
    vectorTpl: function (tpl, pen, live) { // (3.66) the settings for new paths and shapes (and the Pen's colour, size, opacity they take)
      INKOPT.vector.tpl = tpl; if (pen) { INKOPT.pen.c = pen.c; INKOPT.pen.s = Math.round(pen.s * 100) / 100; INKOPT.pen.o = pen.o; }
      applyInk(); if (!live) { savePref(); if (PREF.tool === 'vector') setTool('vector'); }
    },
    navPref: function (on) { if (!!PREF.nav !== !!on) { PREF.nav = !!on; savePref(); } }, // (3.39) the map left open
    mapBox: function (v) { // (3.82, #290) the small map's size and place, for each kind of screen
      var k = devClass(); if (!v) return PREF.mapBox && PREF.mapBox[k]; PREF.mapBox = PREF.mapBox || {}; PREF.mapBox[k] = Object.assign(PREF.mapBox[k] || {}, v); savePref();
    },
    // (3.84) Lineage: its choices, kept on this device (look, how a card is added, the last kind, the size of the words); the tools step aside while it is on.
    tidyPref: function (v) { if (v) { PREF.tidy = Object.assign(PREF.tidy || {}, v); savePref(); } return PREF.tidy || null; }, // (3.88, #300) the way last used, the shades
    ldPref: function () { return PREF.twin || null; }, // (3.101, #362) linked duplicates: how they are made, when the mark shows
    names: function () { return PREF.names || null; }, // (3.98, #342) which names show on the page, and how far out
    // (3.91, #297) Words picked with the lasso: where their row is, what a new card is, whether they stay in the text; Collect; the Colours card.
    wordPref: function (v) { if (v) { PREF.words = Object.assign(PREF.words || {}, v); savePref(); } return PREF.words || null; },
    stickyColour: function () { return PREF.stickyC || STICKY_C[0]; },
    collect: function (l) { collectPut(l); }, wordColour: function (b, set) { var c = 'ink'; colourPop(b, { k: 'words', get: function () { return c; }, set: function (x, done) { if (done) { c = x; set(x); } } }); },
    wordHighlight: function (b, set) { colourPop(b, hlTarget('', set)); }, // (3.92.2)
    mapUse: function (v) { if (v) { PREF.mapUse = Object.assign(PREF.mapUse || {}, v); savePref(); } return PREF.mapUse || null; }, // (3.99, #343) how the map is used: way, sw, fr
    linBars: function () { if (typeof mvSoon === 'function') mvSoon(); }, // (3.100, #360) Nest's small bar with back and forward came or went
    spacePref: function (v) { if (v) { PREF.space = Object.assign(PREF.space || {}, v); savePref(); } return PREF.space || null; }, // (3.102, #361) the space: way 'win' | 'drw', box: where its window stands
    linPref: function (v) { if (v) { PREF.lineage = Object.assign(PREF.lineage || {}, v); savePref(); } return PREF.lineage || null; },
    lineage: function (on) {
      if (on) { closeMenu(); closeViewMenu(); $('pop').classList.add('hidden'); showFmt(false); if (window.QNUsage) QNUsage.act('lineage'); }
      document.body.classList.toggle('lin-on', on); document.body.classList.remove('lin-tools'); $('toolsBtn').setAttribute('aria-pressed', !on && PREF.showTools ? 'true' : 'false');
    },
    // (3.86) Nest: other notes as cards. linNotes: the notes with these words; linParts: the cards in one; linNote: one as it is now; linOpen: go there.
    linNotes: function (q) {
      var w = String(q || '').toLowerCase().trim();
      return live().filter(function (n) { return n !== S.cur && (!w || (String(n.title || '') + ' ' + String(n.body || '')).toLowerCase().indexOf(w) >= 0); })
        .sort(function (a, b) { return String(b.updated).localeCompare(String(a.updated)); }).slice(0, 30).map(function (n) {
          var t = plainWords(n.title) || plainWords(n.body).slice(0, 60) || 'Untitled', s = plainWords(n.body); return { id: n.id, title: t, sub: s && s.indexOf(t) !== 0 ? s.slice(0, 70) : 'Whole note', src: 'qn://note/' + encodeURIComponent(n.id), w: 460, h: 340 };
        });
    },
    linParts: function (id) {
      var n = noteById(id); if (!n) return []; var out = [], tb = {}, abs = [], K = { sticky: 'Sticky', card: 'Card', sheet: 'Sheet', kraft: 'Cardboard' };
      (n.ink || []).forEach(function (l) { (l && l._ab || []).forEach(function (a) { abs.push(a); if (a.tb) tb[a.tb] = a; }); });
      function add(t, k, x, y, w, h, c) { var z = Math.min(1, 520 / Math.max(w, h * 1.2)); out.push({ title: t, sub: k, y: y, x: x, src: 'qn://note/' + encodeURIComponent(n.id) + '#' + [x, y, Math.max(1, w), Math.max(1, h)].map(function (v) { return Math.round(v); }).join(',') + (c ? '&c=' + c : ''), w: Math.round(Math.max(220, w * z)), h: Math.round(Math.max(140, h * z + 34)) }); }
      abs.forEach(function (a) { if (!a.tb) { var m = abs.filter(function (q) { return q.p === a.id; }).length + (n.boxes || []).filter(function (b) { return b.ab === a.id; }).length; add(a.n || 'Artboard', 'Artboard' + (m ? ', ' + m + (m > 1 ? ' cards' : ' card') : ''), a.x, a.y, a.w, a.h); } });
      (n.boxes || []).forEach(function (b) { var bm = window.QNPart.of(b), t = plainWords(bm); if (!t) return; var a = tb[b.id], t1 = bm.split('\n').map(plainWords).filter(Boolean)[0] || t, tr = t.slice(t1.length).trim(); add(t1.slice(0, 60), (a && K[a.st] || 'Text') + (tr ? ' \u00b7 ' + tr.slice(0, 80) : ''), b.x, b.y, b.w || 320, a ? a.h : Math.max(60, Math.min(900, Math.ceil(t.length / Math.max(10, (b.w || 320) / 8.6)) * 26 + 20)), b.id); });
      if (out.length === 1 && !abs.length) return [];
      return out.sort(function (a, b) { return a.y - b.y || a.x - b.x; }).slice(0, 60);
    },
    linNote: function (src) {
      var L = noteLinkOf(src), n = L && noteById(L.id); if (!n) return { title: '', html: '', gone: true };
      var k = src + '|' + n.updated + '|' + (n.v || 0), c = linSeen[k]; if (c) return c;
      var b = L.c && (n.boxes || []).filter(function (x) { return x.id === L.c; })[0], one = !L.r && (n.boxes || []).length === 1 && !(window.QNInk && window.QNInk.hasInk(n.ink)) ? n.boxes[0] : null, w = b || one, h = '';
      try { h = w ? LIB.md.render(String(window.QNPart.of(w)).slice(0, 1500).replace(/^(\s*)[-*+] \[ \] /gm, '$1- \u2610 ').replace(/^(\s*)[-*+] \[[xX]\] /gm, '$1- \u2611 ').replace(/<\/?(u|mark|span|s|sub|sup)[^>]*>/gi, '')).replace(/<img[^>]*>/g, '').replace(/<a [^>]*>|<\/a>/g, '') : pagePreview(n, L.r); } catch (e) {}
      if (Object.keys(linSeen).length > 60) linSeen = {};
      return linSeen[k] = { title: n.title || 'Untitled', html: h, words: !!w };
    },
    // (3.103, #361) The space: one in another note { nm its name, title, html a picture of it }, or null; the words of another note's card.
    linSpace: function (id, ab) {
      var n = noteById(id), a = null, last = null; if (!n || n === S.cur) return null; (n.ink || []).forEach(function (l) { (l && l._ab || []).forEach(function (q) { if (q.sp && !q.tb) { last = q; if (q.id === ab) a = q; } }); }); a = a || last; if (!a) return null;
      var k = 'sp|' + id + '|' + a.id + '|' + n.updated + '|' + (n.v || 0), c = linSeen[k]; if (c) return c; var h = ''; try { h = pagePreview(n, { x: a.x, y: a.y, w: a.w, h: a.h }); } catch (e) {}
      return linSeen[k] = { nm: a.n || 'Space', title: plainWords(n.title) || plainWords(n.body).slice(0, 40) || 'Untitled', html: h };
    },
    linRaw: function (id) { return noteById(id); }, // (3.104) the note as it is saved, only to read from
    linWords: function (src) {
      var L = noteLinkOf(src), n = L && noteById(L.id), B = n && n.boxes || [], b = L && L.c ? B.filter(function (q) { return q.id === L.c; })[0] : n && !L.r && B.length === 1 && !(window.QNInk && window.QNInk.hasInk(n.ink)) ? B[0] : null; if (!b) return null; var st = b.st || '', sc = b.sc || '';
      (n.ink || []).forEach(function (l) { (l && l._ab || []).forEach(function (q) { if (q.tb === b.id) { st = q.st || st; sc = q.sc || sc; } }); }); return { md: window.QNPart.of(b), st: st, sc: sc };
    },
    linOpen: function (src) {
      var L = noteLinkOf(src), n = L && noteById(L.id); if (!n) { toast('That note isn\'t here (deleted, or not synced yet).'); return; }
      if (S.canvas) S.canvas.flush(); openNote(n, false, 'tab');
      setTimeout(function () { if (!S.canvas || S.cur !== n || S.canvas.lineage()) return; if (!(L.c && S.canvas.showBox(L.c)) && L.r) S.canvas.showRect(L.r); }, 350);
    },
    linVoice: function (id) { S.vPick = { t: Date.now(), b: { id: id } }; voiceTool(); },
    imageUrl: function (src) { return isLocalRef(src) ? attachmentUrl(refName(src)) : Promise.resolve(src); },
    textLook: function (t) { Object.assign(INKOPT.text, t); savePref(); if (PREF.tool === 'text') setTool('text'); } // tapped text: the card shows its look
  };
  // (3.33, #90) While a pen line or a moved thing passes under a button, a tab, the tool rail or another floating
  // control, that control fades out; it comes back a moment after the pen or finger lifts.
  var DODGE = '#topChrome .bar > :not(.spacer), #tabBar, #tools .tool-row, #tools .tool-opts:not(.shv), #tools .shelf, #menuFab, #viewCtl, #toolQuick, #penQuick, .qn-map:not(.full), .qn-modebtn, .qn-scrollbtn, .qn-spacebtn, .sp-win:not(.aside), .qn-tidybtn, .qn-linpill, .tl-wheel, .tl-puck, .tl-corner, .tl-pal, #fbSlotNote';
  var dodged = [], dodgeT = 0, dodgeLast = 0, dodgeRects = null;
  function uiDodge(x, y) {
    if (x == null) {
      dodgeRects = null;
      clearTimeout(dodgeT);
      if (dodged.length) dodgeT = setTimeout(function () { dodged.forEach(function (e) { e.classList.remove('qn-dodge'); e.classList.add('qn-undodge'); }); dodged = []; }, 500);
      return;
    }
    var now = performance.now(); if (now - dodgeLast < 40) return; dodgeLast = now;
    clearTimeout(dodgeT);
    var pad = 18;
    // (3.38) The controls' places are read once per gesture: searching the whole page on every pen move was the
    // biggest single cost while drawing on a busy page.
    if (!dodgeRects) { dodgeRects = []; document.querySelectorAll(DODGE).forEach(function (e) { var r = e.getBoundingClientRect(); if (r.width) dodgeRects.push([e, r]); }); }
    for (var i = 0; i < dodgeRects.length; i++) {
      var e = dodgeRects[i][0], r = dodgeRects[i][1];
      if (dodged.indexOf(e) >= 0) continue;
      if (x > r.left - pad && x < r.right + pad && y > r.top - pad && y < r.bottom + pad) { e.classList.remove('qn-undodge'); e.classList.add('qn-dodge'); dodged.push(e); }
    }
  }
  function openNote(n, isNew) {
    setTimeout(function () { if (typeof collectBar === 'function') collectBar(); }, 0); // (3.59) the Collect bar follows you between notes
    if (typeof hideOverview === 'function') hideOverview();
    if (!isNew && Date.now() - (sync.status().lastSynced || 0) > 5000) setTimeout(function () { sync.run({ pull: true }); }, 0); // (3.39) the newest from other devices
    if (S.cur) closeNote();
    if ((PREF.voiceNew || []).indexOf(n.id) > -1 && !(V.on && V.noteId === n.id)) { PREF.voiceNew = PREF.voiceNew.filter(function (x) { return x !== n.id; }); savePref(); } // (3.53) seen: no more highlight
    S.cur = n; S.lastOpened = n.id; recentMark('n:' + n.id);
    S.view = 'note'; dockFeedback(); if (window.QNUsage) QNUsage.screen('note');
    $('listView').classList.add('hidden'); $('editorView').classList.remove('hidden');
    closeMenu();
    try { if (S.tabSwitch) history.replaceState({ v: 'note' }, ''); else history.pushState({ v: 'note' }, ''); } catch (e) {}
    $('noteTitle').value = n.title || '';
    setPin(n.pinned);
    renderLabelsRow(); renderConflict(); renderMeta();
    $('canvasWrap').scrollTo(0, 0);
    S.canvas = new window.QNCanvas.NoteCanvas($('canvasHost'), $('canvasWrap'), n, canvasHooks);
    applyViewPrefs();
    // A new note types straight away; others open with the tool last picked on the rail (the Hand at first).
    var pk = PREF.picked || 'hand';
    setTool(isNew || !PREF.showTools ? 'type' : (pk === 'erase' || pk === 'select' || pk === 'lasso' ? 'hand' : pk));
    renderLayers();
    if ((PREF.tl || 'rail') === 'ws') setTimeout(function () { if (S.canvas && S.canvas.clearTop) S.canvas.clearTop(); }, 60); // (#272) the title starts below the workspace row
    $('undoBtn').disabled = true; $('redoBtn').disabled = true;
    if (isNew) setTimeout(function () { S.canvas.focusStart(); }, 50);
  }
  function reopen() { var n = S.cur, top = $('canvasWrap').scrollTop, oh = S.canvas.history && S.canvas.history(); S.canvas.destroy(); S.canvas = new window.QNCanvas.NoteCanvas($('canvasHost'), $('canvasWrap'), n, canvasHooks); if (S.canvas.adoptHistory) S.canvas.adoptHistory(oh); applyViewPrefs(); applyInk(); S.canvas.setTool(cvTool(PREF.tool)); if (S.vo) S.canvas.viewOnly(true); renderLayers(); $('noteTitle').value = n.title || ''; setPin(n.pinned); renderLabelsRow(); renderConflict(); renderMeta(); $('canvasWrap').scrollTop = top; }
  var openNote0 = openNote, showList0 = null;
  openNote = function () { var r = openNote0.apply(this, arguments); renderImportBar(); return r; };
  // ---------- Tabs (3.29, #53): several notes open at once ----------
  // A note opened from the list goes in the tab in use; a note link (in text, or Open ↗ on a linked note) opens in a
  // new tab next to it, and so does ••• › Open another note in a new tab. The strip shows from two tabs on. The tabs
  // (and the note you were in) come back when the app opens again.
  var TABS = { ids: [], cur: null, inNote: false, newNext: false, closed: [] }; // closed (3.81): what was closed, newest last, each time as a group
  try { var tj = JSON.parse(localStorage.getItem('qn-tabs') || '{}'); TABS.ids = (tj.ids || []).map(String); TABS.cur = tj.cur || null; TABS.inNote = !!tj.inNote; TABS.closed = (tj.cl || []).filter(Array.isArray); } catch (e) {}
  function saveTabs() { try { localStorage.setItem('qn-tabs', JSON.stringify({ ids: TABS.ids, cur: TABS.cur, inNote: S.view === 'note', cl: TABS.closed })); } catch (e) {} }
  function tabName(n) {
    var t = (n.title || '').trim();
    if (!t) {
      // (3.32) No title: use the first line of the text, without HTML tags or Markdown marks (a tab once showed "<u Driti</u").
      var src = String((n.boxes && n.boxes[0] && n.boxes[0].md) || n.body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '');
      t = src.split('\n').map(function (l) { return l.replace(/^[#>\s*_`\-]+|[*_`\[\]()]/g, ' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean)[0] || '';
    }
    return (t || 'Untitled').slice(0, 40);
  }
  function renderTabs() {
    var bar = $('tabBar'); if (!bar) return;
    // Only a deleted note leaves the tabs; one not loaded yet (before the first sync) keeps its place.
    TABS.ids = TABS.ids.filter(function (id, i, all) { return all.indexOf(id) === i && !(notes[id] && notes[id].deleted); });
    var shown = TABS.ids.filter(function (id) { return noteById(id) || (S.cur && S.cur.id === id); });
    if (tabLay() === 'list') { renderTabList(bar, shown); saveTabs(); return; } // (3.81, #292 #296)
    $('tabCntW').classList.add('hidden'); closeTabList(); bar.classList.remove('pins');
    var show = S.view === 'note' && shown.length > 0, mini = show && !PREF.tabsOn; // (3.76, items 10–11) hidden at first: a small pill instead
    bar.classList.toggle('hidden', !show);
    bar.classList.toggle('mini', mini);
    document.body.classList.toggle('has-tabs', show && !mini);
    var ADD = '<button type="button" class="tab-add" data-tadd aria-label="Open another note in a new tab" title="Open another note in a new tab">+</button>',
      ALL = '<button type="button" class="tab-add tab-all" data-tcloseall aria-label="Close all tabs" title="Close all tabs"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="13" height="12" rx="2"/><path d="M8 7V5a2 2 0 012-2h9a2 2 0 012 2v9a2 2 0 01-2 2h-3M7 11l5 5M12 11l-5 5"/></svg></button>'; // (3.61, #226)
    if (mini) {
      bar.innerHTML = '<button type="button" class="tab-add tab-cnt" data-tshow aria-label="Show the tabs (' + shown.length + ' open)" title="Show the tabs"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="8" width="13" height="12" rx="2"/><path d="M8 8V6a2 2 0 012-2h9a2 2 0 012 2v8a2 2 0 01-2 2h-3"/></svg><b>' + shown.length + '</b></button>' + ADD + ALL;
    } else { bar.style.right = ''; bar.style.top = ''; }
    placeMini();
    if (show && !mini) {
      bar.innerHTML = '<div class="tab-scroll">' + shown.map(function (id) {
        var n = (S.cur && S.cur.id === id) ? S.cur : noteById(id), on = S.cur && S.cur.id === id;
        return '<button type="button" class="tab' + (on ? ' on' : '') + '" role="tab" aria-selected="' + !!on + '" data-tab="' + esc(id) + '"><span>' + esc(tabName(n)) + '</span><i data-tclose="' + esc(id) + '" role="button" aria-label="Close this tab" title="Close this tab">×</i></button>';
      }).join('') + '</div><div class="tab-end">' + ADD + ALL + // (3.76) +, Close all and Hide stay at the strip's end; only the tabs scroll
        '<button type="button" class="tab-add tab-hide" data-thide aria-label="Hide the tabs" title="Hide the tabs"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg></button></div>';
      var on = bar.querySelector('.tab.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    tabsPillNow(shown);
    saveTabs();
  }
  function tabsPillNow(shown) { var pill = $('tabsPill'); if (pill) { var others = shown.length; pill.classList.toggle('hidden', S.view === 'note' || others < 1); pill.textContent = 'Open tabs (' + others + ')'; } }
  // (3.81, #292 #293 #296) The open notes as a list: their number sits after the back arrow, a tap opens the list. The strip of
  // 3.76 is still there: Settings › Look › Open notes. Pins are kept on this device, never in a note: PREF.tabPin.a = shown with
  // every note, PREF.tabPin.w = pairs of notes that show each other. A pin stays when the note's tab is closed.
  function tabLay() { return PREF.tabLay === 'strip' ? 'strip' : 'list'; }
  function tabPins() { var p = PREF.tabPin || {}; return { a: (p.a || []).slice(), w: (p.w || []).filter(function (x) { return x && x[0] && x[1]; }) }; }
  function liveNote(id) { var n = S.cur && S.cur.id === id ? S.cur : notes[id]; return n && !n.deleted ? n : null; }
  function pinKind(id) { // 'a' always, 'w' with the note that is open, or ''
    var p = tabPins(), c = S.cur && S.cur.id;
    return p.a.indexOf(id) >= 0 ? 'a' : p.w.some(function (x) { return c && c !== id && (x[0] === id && x[1] === c || x[1] === id && x[0] === c); }) ? 'w' : '';
  }
  function pinSet(id, k) {
    var p = tabPins(), c = S.cur && S.cur.id;
    p.a = p.a.filter(function (x) { return x !== id; });
    p.w = p.w.filter(function (x) { return !(x[0] === id && x[1] === c || x[1] === id && x[0] === c); });
    if (k === 'a') p.a.push(id); else if (k === 'w' && c && c !== id) p.w.push([c, id]);
    PREF.tabPin = p; savePref();
  }
  function pinTabs() { // the pinned notes to show with the open one (none if that would only be the open note itself)
    var c = S.cur && S.cur.id; if (!c) return [];
    var p = tabPins(), ids = p.a.slice();
    p.w.forEach(function (x) { var o = x[0] === c ? x[1] : x[1] === c ? x[0] : null; if (o && ids.indexOf(o) < 0) ids.push(o); });
    ids = ids.filter(function (id) { return liveNote(id); });
    return ids.some(function (id) { return id !== c; }) ? ids : [];
  }
  var TLI = { peek: null, ask: null };
  function renderTabList(bar, shown) {
    var note = S.view === 'note' && !!S.cur, pins = note ? pinTabs() : [], had = bar.classList.contains('pins') && !bar.classList.contains('hidden');
    $('tabCntW').classList.toggle('hidden', !note);
    var b = $('tabCnt'), say = shown.length === 1 ? '1 open note: show the list' : shown.length + ' open notes: show the list';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="8" width="13" height="12" rx="2"/><path d="M8 8V6a2 2 0 012-2h9a2 2 0 012 2v8a2 2 0 01-2 2h-3"/></svg><b>' + shown.length + '</b>';
    b.setAttribute('aria-label', say); b.title = say;
    bar.classList.remove('mini'); bar.classList.toggle('pins', pins.length > 0); bar.classList.toggle('hidden', !pins.length);
    bar.style.right = ''; bar.style.top = '';
    document.body.classList.toggle('has-tabs', pins.length > 0 && innerWidth < 700);
    bar.innerHTML = pins.length ? '<div class="tab-scroll">' + pins.map(function (id) {
      var on = S.cur.id === id;
      return '<button type="button" class="tab' + (on ? ' on' : '') + '" role="tab" aria-selected="' + on + '" data-tab="' + esc(id) + '">' + icon('pin-fill') + '<span>' + esc(tabName(liveNote(id))) + '</span></button>';
    }).join('') + '</div>' : '';
    if (had !== pins.length > 0 && S.canvas && S.canvas.relayout) { S.canvas.relayout(); setTimeout(function () { if (S.canvas && S.canvas.clearTop) S.canvas.clearTop(); }, 80); } // the title stays clear of the tabs and what moves down with them
    tabsPillNow(shown);
    if (!note) closeTabList(); else if (tabListOpen()) drawTabList();
  }
  function tabListOpen() { return !$('tabList').classList.contains('hidden'); }
  function closeTabList() { if (!tabListOpen()) return; $('tabList').classList.add('hidden'); $('tabList').innerHTML = ''; $('tabCnt').setAttribute('aria-expanded', 'false'); TLI.peek = TLI.ask = null; }
  function lastClosed() { // the newest group that can still come back
    for (var i = TABS.closed.length - 1; i >= 0; i--) { var g = TABS.closed[i].filter(function (id) { return liveNote(id) && TABS.ids.indexOf(id) < 0; }); if (g.length) return { i: i, ids: g }; }
    return null;
  }
  function drawTabList() {
    var L = $('tabList'), old = L.querySelector('.tr-rows'), y = old ? old.scrollTop : 0, c = S.cur.id;
    var open = TABS.ids.filter(liveNote), rows = open.concat(pinTabs().filter(function (id) { return open.indexOf(id) < 0; })), lc = lastClosed();
    L.innerHTML = '<div class="tr-rows">' + rows.map(function (id) {
      var n = liveNote(id), nm = tabName(n), k = pinKind(id), isOpen = open.indexOf(id) >= 0, a = ' data-tid="' + esc(id) + '"', h;
      h = '<div class="tr' + (id === c ? ' on' : '') + (isOpen ? '' : ' off') + '"><button type="button" class="tr-n" data-tl="go"' + a + (id === c ? ' aria-current="true"' : '') + '>' + esc(nm) + '</button>' +
        '<button type="button" class="tr-b" data-tl="peek"' + a + ' aria-expanded="' + (TLI.peek === id) + '" aria-label="Look at ' + esc(nm) + '" title="Look at it here"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">' + LIC.eye + '</svg></button>' +
        '<button type="button" class="tr-b" data-tl="ask"' + a + ' aria-pressed="' + !!k + '" aria-expanded="' + (TLI.ask === id) + '" aria-label="Pin ' + esc(nm) + '" title="Pin it as a tab">' + icon(k ? 'pin-fill' : 'pin') + '</button>' +
        (isOpen ? '<button type="button" class="tr-b" data-tl="x"' + a + ' aria-label="Close ' + esc(nm) + '" title="Close it (the note stays)">\u00d7</button>' : '<span class="tr-b" aria-hidden="true"></span>') + '</div>';
      if (TLI.ask === id) h += '<div class="tr-pin" role="group" aria-label="Pin">' + (id === c ? '' : '<button type="button" data-tl="pw"' + a + ' aria-pressed="' + (k === 'w') + '" title="Each of the two shows as a tab while the other is open">With this note</button>') +
        '<button type="button" data-tl="pa"' + a + ' aria-pressed="' + (k === 'a') + '" title="It shows as a tab whichever note is open">Always</button>' + (k ? '<button type="button" data-tl="p0"' + a + '>Unpin</button>' : '') + '</div>';
      if (TLI.peek === id) h += '<div class="tr-pic"' + cardBg(n) + '>' + (N.hasInk(n) ? pagePreview(n) : n.body ? preview(n) : '<p class="where">Empty note</p>') + '</div>';
      return h;
    }).join('') + '</div><div class="tr-foot"><button type="button" data-tl="add"><em>+</em><span>Open a note</span></button>' +
      (open.length ? '<button type="button" data-tl="all"><em>\u00d7</em><span>Close all</span></button>' : '') +
      (lc ? '<button type="button" data-tl="re"><em>' + icon('undo') + '</em><span>' + (lc.ids.length === 1 ? 'Reopen \u201c' + esc(tabName(liveNote(lc.ids[0]))) + '\u201d' : 'Reopen closed tabs (' + lc.ids.length + ')') + '</span></button>' : '') + '</div>';
    var r = document.querySelector('#topChrome .bar').getBoundingClientRect(), cr = $('tabCnt').getBoundingClientRect();
    L.style.top = Math.round(r.bottom) + 'px'; L.style.left = (innerWidth >= 700 ? Math.round(cr.left) : 8) + 'px'; L.style.maxHeight = Math.max(160, innerHeight - r.bottom - 14) + 'px';
    L.querySelector('.tr-rows').scrollTop = y;
    var sp = TLI.show && L.querySelector('[data-tl="' + (TLI.show === 'ask' ? 'ask' : 'peek') + '"][aria-expanded="true"]'); TLI.show = null;
    if (sp) { var nx = sp.closest('.tr').nextElementSibling; if (nx && nx.scrollIntoView) nx.scrollIntoView({ block: 'nearest' }); }
  }
  $('tabCnt').onclick = function () {
    if (tabListOpen()) { closeTabList(); return; }
    closeMenu(); closeViewMenu(); if (S.canvas) S.canvas.flush();
    $('tabList').classList.remove('hidden'); $('tabCnt').setAttribute('aria-expanded', 'true'); drawTabList();
  };
  $('tabList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tl]'); if (!b) return;
    var a = b.dataset.tl, id = b.dataset.tid, n = id && liveNote(id);
    if (a === 'go') { closeTabList(); if (n && n !== S.cur) { if (S.canvas) S.canvas.flush(); openNote(n); } return; }
    if (a === 'peek' || a === 'ask') { TLI[a] = TLI[a] === id ? null : id; TLI[a === 'peek' ? 'ask' : 'peek'] = null; TLI.show = a; drawTabList(); return; }
    if (a === 'pw' || a === 'pa' || a === 'p0') { pinSet(id, a === 'p0' ? '' : a.charAt(1)); TLI.ask = null; renderTabs(); return; }
    if (a === 'x') { if (TLI.peek === id) TLI.peek = null; if (TLI.ask === id) TLI.ask = null; closeTab(id); return; }
    if (a === 'add') { closeTabList(); newTabPick(); return; }
    if (a === 'all') { closeTabList(); closeAllTabs(); return; }
    if (a === 're') { var g = lastClosed(); if (!g) return; TABS.closed.splice(g.i); TABS.ids = TABS.ids.concat(g.ids).slice(0, 12); renderTabs(); }
  });
  document.addEventListener('pointerdown', function (e) { if (tabListOpen() && !e.target.closest('#tabList, #tabCnt, #toast')) closeTabList(); }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && tabListOpen()) { closeTabList(); $('tabCnt').focus(); } });
  addEventListener('resize', function () { if (tabLay() !== 'list' || S.view !== 'note') return; document.body.classList.toggle('has-tabs', innerWidth < 700 && $('tabBar').classList.contains('pins')); if (tabListOpen()) drawTabList(); });
  // (3.76) Where the tabs' pill goes: on the tablet in the top row, just before its buttons; on the phone at the top right,
  // clear of the tool rail and the workspace row (beside them if it fits, else under them).
  function placeMini() {
    var bar = $('tabBar'); if (!bar || !bar.classList.contains('mini') || bar.classList.contains('hidden')) return;
    var bt = document.querySelector('#topChrome .bar'), ic = bt && [].slice.call(bt.children).filter(function (e) { return !e.classList.contains('spacer') && e.id !== 'backBtn' && !e.classList.contains('xl') && e.offsetWidth; })[0];
    if (innerWidth >= 700 && ic) { bar.style.top = ''; bar.style.right = Math.max(8, innerWidth - ic.getBoundingClientRect().left + 6) + 'px'; return; }
    var obs = ['#tools .tl-wstop', '#tools .tool-row'].map(function (q) { return document.querySelector(q); }).filter(function (e) { return e && e.offsetWidth && !e.closest('.hidden'); }).map(function (e) { return e.getBoundingClientRect(); });
    var w = bar.offsetWidth, h = bar.offsetHeight, ct = $('topChrome').getBoundingClientRect().top, t0 = ct + 54, W = innerWidth, beside = [];
    var hit = function (r, t) { return obs.filter(function (o) { return o.left < W - r && o.right > W - r - w && o.top < t + h && o.bottom > t; }); };
    obs.forEach(function (o) { if (o.left > W / 2 && o.width < W / 2) beside.push(Math.round(W - o.left + 6)); }); // (3.77, #274) beside a rail of two columns
    var best = [8, 70].concat(beside).filter(function (r) { return W - r - w >= 6; }).filter(function (r) { return !hit(r, t0).length; })[0], top = t0;
    if (best == null) { best = 8; hit(8, t0).forEach(function (o) { top = Math.max(top, o.bottom + 6); }); }
    bar.style.right = best + 'px'; bar.style.top = top === t0 ? '' : (top - ct) + 'px';
  }
  addEventListener('resize', function () { placeMini(); });
  // (3.34) Drag a tab to change its place: hold a tab (a mouse: just drag) and slide it along the strip.
  (function () {
    var bar = $('tabBar'), dg = null;
    function clear() { if (!dg) return; clearTimeout(dg.t); if (dg.on) { dg.el.classList.remove('dragging'); dg.el.style.transform = ''; bar.style.touchAction = ''; } dg = null; }
    bar.addEventListener('pointerdown', function (e) {
      var t = e.target.closest('.tab[data-tab]'); if (!t || e.target.closest('[data-tclose]') || bar.classList.contains('pins')) return;
      dg = { el: t, id: t.dataset.tab, x0: e.clientX, id2: e.pointerId, on: false, mouse: e.pointerType === 'mouse' };
      if (!dg.mouse) dg.t = setTimeout(function () { if (dg) { dg.on = true; t.classList.add('dragging'); bar.style.touchAction = 'none'; try { bar.setPointerCapture(dg.id2); } catch (x) {} if (navigator.vibrate) navigator.vibrate(8); } }, 350);
    });
    bar.addEventListener('pointermove', function (e) {
      if (!dg || e.pointerId !== dg.id2) return;
      var dx = e.clientX - dg.x0;
      if (!dg.on) { if (dg.mouse && Math.abs(dx) > 6) { dg.on = true; dg.el.classList.add('dragging'); try { bar.setPointerCapture(dg.id2); } catch (x) {} } else { if (!dg.mouse && Math.abs(dx) > 8) { clearTimeout(dg.t); dg = null; } return; } }
      dg.el.style.transform = 'translateX(' + dx + 'px)';
      // Passing the middle of a neighbour swaps places with it.
      var tabs = [].slice.call(bar.querySelectorAll('.tab[data-tab]')), me = dg.el.getBoundingClientRect(), mid = me.left + me.width / 2, i = tabs.indexOf(dg.el);
      var j = tabs.findIndex(function (o) { if (o === dg.el) return false; var r = o.getBoundingClientRect(); return mid > r.left && mid < r.right; });
      if (j >= 0 && j !== i) {
        var ids = TABS.ids, a = ids.indexOf(dg.id), b = ids.indexOf(tabs[j].dataset.tab);
        if (a >= 0 && b >= 0) {
          var before = dg.el.getBoundingClientRect().left;
          ids.splice(b, 0, ids.splice(a, 1)[0]);
          if (j > i) tabs[j].parentNode.insertBefore(dg.el, tabs[j].nextSibling); else tabs[j].parentNode.insertBefore(dg.el, tabs[j]); // (3.76) inside the tabs' own scroller
          dg.x0 += dg.el.getBoundingClientRect().left - before; // the tab stays under the finger
          dg.el.style.transform = 'translateX(' + (e.clientX - dg.x0) + 'px)'; dg.moved = true; saveTabs();
        }
      }
    });
    function up(e) { if (!dg) return; var was = dg.on; clear(); if (was) { bar._noClick = Date.now(); renderTabs(); } }
    bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
    bar.addEventListener('click', function (e) { if (bar._noClick && Date.now() - bar._noClick < 400) { e.stopPropagation(); e.preventDefault(); } }, true);
  })();
  var openNote2 = openNote;
  openNote = function (n, isNew, how) {
    if (!n) return;
    var i = TABS.ids.indexOf(n.id), curI = S.cur ? TABS.ids.indexOf(S.cur.id) : TABS.ids.indexOf(TABS.cur);
    if (i < 0) {
      // (3.30) Every note opened gets its own tab, next to the one in use (the user's wish: tabs are the normal way).
      if (how === 'replace' && curI >= 0) TABS.ids[curI] = n.id;
      else TABS.ids.splice(curI < 0 ? TABS.ids.length : curI + 1, 0, n.id);
      if (TABS.ids.length > 12) { var drop = TABS.ids.filter(function (id) { return id !== n.id; })[0]; TABS.ids.splice(TABS.ids.indexOf(drop), 1); }
    }
    TABS.newNext = false; TABS.cur = n.id;
    S.tabSwitch = S.view === 'note' && !!S.cur; // from one note to another: no extra step for the back button
    try { return openNote2.apply(this, [n, isNew]); } finally { S.tabSwitch = false; renderTabs(); }
  };
  // (3.61, #226, #228) Close all tabs: from the strip and from the Open tabs pictures. The notes stay as they are; Undo brings the tabs back.
  function closeAllTabs() {
    var prev = TABS.ids.slice(), cur = TABS.cur, n = prev.filter(function (id) { return noteById(id) || (S.cur && S.cur.id === id); }).length;
    if (!n) return;
    hideOverview();
    TABS.ids = []; TABS.cur = null; tabClosed(prev);
    if (S.view === 'note') { if (history.state && history.state.v === 'note') history.back(); else { closeNote(); showList(); } } else renderTabs();
    toast(n === 1 ? 'Closed the tab' : 'Closed ' + n + ' tabs', 'Undo', function () { TABS.ids = prev.concat(TABS.ids.filter(function (id) { return prev.indexOf(id) < 0; })).slice(0, 12); TABS.cur = cur; TABS.closed.pop(); renderTabs(); var m = cur && noteById(cur); if (m && S.view === 'note') openNote(m); }, 6000);
  }
  function tabClosed(ids) { TABS.closed.push(ids); if (TABS.closed.length > 10) TABS.closed.shift(); } // (3.81, #293) for Reopen in the list
  function closeTab(id) {
    var i = TABS.ids.indexOf(id); if (i < 0) return;
    tabClosed([id]);
    TABS.ids.splice(i, 1);
    if (S.cur && S.cur.id === id) {
      var next = TABS.ids[Math.min(i, TABS.ids.length - 1)], n = next && noteById(next);
      if (n) { if (S.canvas) S.canvas.flush(); openNote(n); return; }
      TABS.cur = null;
      if (history.state && history.state.v === 'note') history.back(); else { closeNote(); showList(); }
      return;
    }
    renderTabs();
  }
  document.addEventListener('click', function (e) {
    var c = e.target.closest && e.target.closest('#tabBar [data-tclose]');
    if (c) { // (3.79.1, #291) a tab cut off by the strip's edge only switches: its × is not for the taking
      var tb = c.closest('.tab'), sc = tb && tb.parentNode, cut = false;
      if (tb && sc) { var ta = tb.getBoundingClientRect(), sa = sc.getBoundingClientRect(); cut = ta.left < sa.left - 1 || ta.right > sa.right + 1; }
      if (!cut) { e.stopPropagation(); closeTab(c.dataset.tclose); return; }
    }
    var t = e.target.closest && e.target.closest('#tabBar [data-tab]');
    if (t) { var n = noteById(t.dataset.tab); if (n && (!S.cur || S.cur.id !== n.id)) { if (S.canvas) S.canvas.flush(); openNote(n); } return; }
    if (e.target.closest && e.target.closest('#tabBar [data-tadd]')) { newTabPick(); return; }
    if (e.target.closest && e.target.closest('#tabBar [data-tcloseall]')) { closeAllTabs(); return; }
    if (e.target.closest && e.target.closest('#tabBar [data-tshow], #tabBar [data-thide]')) { PREF.tabsOn = !!e.target.closest('[data-tshow]'); savePref(); renderTabs(); if (S.canvas && S.canvas.relayout) S.canvas.relayout(); return; } // (3.76)
    if (e.target.closest && e.target.closest('#tabsOver [data-toall]')) { e.stopPropagation(); closeAllTabs(); return; }
    if (e.target.closest && e.target.closest('#tabsPill')) { tabsOverview(); return; }
    var tc = e.target.closest && e.target.closest('#tabsOver [data-toclose]');
    if (tc) { e.stopPropagation(); closeTab(tc.dataset.toclose); if (TABS.ids.some(function (id) { return noteById(id); })) tabsOverview(true); else hideOverview(); return; }
    var to = e.target.closest && e.target.closest('#tabsOver [data-topen]');
    if (to) { var tn = noteById(to.dataset.topen); hideOverview(); if (tn) openNote(tn); return; }
    if (e.target.closest && e.target.closest('#tabsOver') && !e.target.closest('.to-card')) hideOverview(); // anywhere but a card (3.41.1: the empty strip used to stay)
  });
  // (3.37) "Open tabs": the tabs spread out as pictures of their pages; tap one to go to it, × to close it.
  function tabsOverview(stay) {
    var ov = $('tabsOver');
    if (!ov) { ov = document.createElement('div'); ov.id = 'tabsOver'; ov.className = 'to-over'; document.body.appendChild(ov); } // (3.61, #227) 'to-over': the feedback button comes out of its bar and stays on top, as over a sheet
    var ids = TABS.ids.filter(function (id) { return noteById(id); });
    if (!ids.length) { hideOverview(); return; } // nothing to show: never leave the frost behind
    ov.innerHTML = '<div class="to-bar"><button type="button" data-toall>Close all tabs</button></div><div class="to-row">' + ids.map(function (id, i) {
      var n = noteById(id), mini = N.hasInk(n) ? pagePreview(n) : (n.body ? preview(n) : '<p class="where">Empty note</p>');
      return '<div class="to-card' + (id === TABS.cur ? ' on' : '') + '" data-topen="' + esc(id) + '"' + cardBg(n) + ' style="--i:' + i + '"><div class="to-head"><b>' + esc(tabName(n)) + '</b><i data-toclose="' + esc(id) + '" role="button" aria-label="Close this tab">×</i></div><div class="to-pic">' + mini + '</div></div>';
    }).join('') + '</div>';
    ov.classList.remove('hidden');
    if (!stay) { ov.classList.remove('open'); void ov.offsetWidth; } ov.classList.add('open');
    var on = ov.querySelector('.to-card.on'); if (on && on.scrollIntoView) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  function hideOverview() { var ov = $('tabsOver'); if (ov) { ov.classList.remove('open'); ov.classList.add('hidden'); } }
  function newTabPick() { // back to the list; the next note opened (or made) goes in a new tab
    TABS.newNext = true;
    if (history.state && history.state.v === 'note') history.back(); else { closeNote(); showList(); }
    toast('Pick a note (or make a new one): it opens in a new tab.', null, null, 3500);
  }
  S.newTabPick = newTabPick;
  function closeNote() {
    var n = S.cur;
    if (!n) return;
    if (S.vo) viewOnly(false);
    if (window.QNUsage) QNUsage.leave(); // (3.62, #242) the note's size as counts, before the page is taken down
    if (S.canvas) { S.canvas.flush(); S.canvas.destroy(); S.canvas = null; }
    saveNow();
    store.settle(n.id); // (3.70, #175) written whole again, as every version reads it
    if (!n.isDraft && N.isEmpty(n) && !n.fileId) { delete notes[n.id]; store.del(n.id); }
    S.cur = null;
    updatePenQuick();
    showFmt(false); closeMenu(); closeViewMenu(); nmOff(); $('pop').classList.add('hidden');
    sync.run();
  }
  function showList() {
    setTimeout(function () { if (typeof renderTabs === 'function') renderTabs(); }, 0);
    S.view = 'list'; dockFeedback(); if (window.QNUsage) QNUsage.screen('list'); if (S.pick) endPick(); setTimeout(renderImportBar, 0); $('collectBar').classList.add('hidden'); // (3.59) back when a note opens
    if (HP && !$('histPanel').classList.contains('hidden')) toggleHist(false); // (3.51, #141) History belongs to the open note
    $('editorView').classList.add('hidden'); $('listView').classList.remove('hidden');
    renderList();
  }
  window.addEventListener('popstate', function (e) {
    var st = e.state || {};
    var wn = !$('whatsNew').classList.contains('hidden');
    if (wn || !$('sheetBack').classList.contains('hidden')) { // back closes the sheet and stays where you are
      if (wn) S.closeWhatsNew(); else closeSheet();
      try { history.pushState(S.sheetState || navState(), ''); } catch (x) {}
      return;
    }
    if (!$('drawer').classList.contains('hidden')) { closeDrawer(true); if (st.v !== 'exit') return; }
    // (3.43, #153) On the notes list with a search open (words typed, or the box in use): back closes the search first.
    if (S.view !== 'note' && (S.q || document.activeElement === $('q'))) {
      $('q').value = S.q = ''; $('q').blur(); $('recent').classList.add('hidden'); renderList();
      try { history.pushState(navState(), ''); } catch (x) {}
      return;
    }
    if (S.view === 'note' && S.vo) { viewOnly(false); try { history.pushState({ v: 'note' }, ''); } catch (x) {} return; } // (3.81, #290) back leaves View only and stays in the note
    if (S.view === 'note' && S.canvas && S.canvas.viewOps.spaceOff()) { try { history.pushState({ v: 'note' }, ''); } catch (x) {} return; } // (3.103) back from the list of notes
    if (S.view === 'note' && S.canvas && S.canvas.viewOps.tidyOff()) { try { history.pushState({ v: 'note' }, ''); } catch (x) {} return; } // (3.98) back from choosing what Tidy may change
    if (S.view === 'note' && S.canvas && S.canvas.viewOps.mapFull(false)) { try { history.pushState({ v: 'note' }, ''); } catch (x) {} return; } // (3.82, #290) back from the full-screen map: the small one
    if (S.view === 'note') { closeNote(); showList(); }
    if (st.v === 'list') { if ((st.f || null) !== S.folder || (st.l || null) !== S.label || !!st.r !== !!S.recent) nav(st.f, st.l, undefined, st.r); return; }
    if (st.v === 'exit') { // at the start screen: back once more to leave
      if (Date.now() - (S.exitTry || 0) < 2500) { hideToast(); history.back(); return; }
      S.exitTry = Date.now();
      toast('Press back again to exit', null, null, 2500);
      try { history.pushState(navState(), ''); } catch (x) {}
    }
  });
  // (3.93.2, #312) × closes the note: it leaves the open notes too (Back keeps it there), and you are at the list. Undo opens it again.
  // (3.94.1, #335) how folder tiles show their names; 'old' is the look up to 3.94.0
  function folderLook() { var v = PREF.folderLook || 'top', c = document.body.classList; ['top', 'two', 'fit'].forEach(function (k) { c.toggle('fl-' + k, v === k); }); }
  folderLook();
  function xPlace() { document.body.classList.toggle('x-right', PREF.noteX === 'right'); }
  xPlace();
  function xNote() {
    var n = S.cur; if (!n || S.view !== 'note') return;
    var id = n.id, i = TABS.ids.indexOf(id), nm = tabName(n);
    if (S.canvas) S.canvas.viewOps.mapFull(false);
    if (i >= 0) { tabClosed([id]); TABS.ids.splice(i, 1); }
    TABS.cur = null; $('backBtn').onclick();
    if (i < 0) return;
    toast('Closed \u201c' + nm + '\u201d', 'Undo', function () {
      var m = noteById(id); if (!m) return; if (TABS.ids.indexOf(id) < 0) TABS.ids.splice(Math.min(i, TABS.ids.length), 0, id);
      TABS.closed = TABS.closed.filter(function (c) { return !(c.length === 1 && c[0] === id); }); openNote(m);
    }, 6000);
  }
  document.querySelectorAll('[data-xnote]').forEach(function (b) { b.onclick = xNote; });
  $('backBtn').onclick = function () {
    if (history.state && history.state.v === 'note') history.back();
    else { closeNote(); showList(); }
  };
  // (3.54.1) Like Keep: + opens a short menu (Voice note, Text note) instead of a separate microphone button.
  function newMenu(open) {
    $('newMenu').classList.toggle('hidden', !open); $('newBack').classList.toggle('hidden', !open);
    $('newFab').setAttribute('aria-expanded', String(!!open));
  }
  $('newFab').onclick = function () { newMenu($('newMenu').classList.contains('hidden')); };
  $('newBack').onclick = function () { newMenu(false); };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('newMenu').classList.contains('hidden')) newMenu(false); });
  $('newMenu').onclick = function (e) {
    var b = e.target.closest('[data-new]'); if (!b) return;
    newMenu(false);
    if (b.dataset.new === 'text') openNote(newDraft(), true);
    else if (V.on) vShowScreen(true); else voiceStart('new'); // (3.53) a voice note into a new note in the main folder
  };

  function setPin(on) {
    $('pinBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('pinBtn').setAttribute('aria-label', on ? 'Unpin note' : 'Pin note');
    $('pinBtn').innerHTML = icon(on ? 'pin-fill' : 'pin');
  }
  $('pinBtn').onclick = function () { S.cur.pinned = !S.cur.pinned; setPin(S.cur.pinned); touchNote(S.cur); };
  $('noteTitle').addEventListener('input', function () {
    S.cur.title = this.value; touchNote(S.cur);
    // (3.32) The tab shows the title as it is typed (it used to stay "Untitled" until the note was reopened).
    var tb = $('tabBar') && $('tabBar').querySelector('.tab.on span'); if (tb) tb.textContent = tabName(S.cur);
  });
  $('noteTitle').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); S.canvas.focusStart(); } });

  function renderMeta() {
    var n = S.cur;
    if (!n || S.view !== 'note') return;
    var folder = pathOf(folderOf(n)).map(function (f) { return f.name; }).join(' / ');
    var state = n.isDraft ? '' : !n.fileId ? (n.dirty ? 'on this device, going to Drive' : '') : n.dirty ? 'waiting to sync' : 'saved in Drive';
    $('noteMeta').textContent = n.isDraft ? (folder ? 'New note in ' + folder : 'New note') : ['Edited ' + fmtWhen(n.updated), folder, state].filter(Boolean).join(' · ');
  }
  function renderLabelsRow() {
    if (!S.cur) return; // labels changed from the notes list: no note is open
    $('noteLabels').innerHTML = (S.cur.labels || []).map(function (l) { return '<span class="chip">' + esc(l) + '</span>'; }).join('');
  }
  function renderConflict() {
    var n = S.cur, c = n && n.conflict;
    $('conflict').classList.add('hidden'); return; // (3.36) changes from two devices are combined by themselves; nothing to choose
    $('conflict').classList.toggle('hidden', !c);
    if (!c) return;
    $('conflictText').textContent = c.trashed ? 'It was deleted on another device. Your version is still here.'
      : 'Your version is kept here and hasn\'t been saved over the other one' + (c.modifiedTime ? ' (changed ' + fmtWhen(c.modifiedTime) + ')' : '') + '.';
    $('keepBoth').textContent = c.trashed ? 'Keep mine' : 'Keep both';
    $('useTheirs').textContent = c.trashed ? 'Delete it here too' : 'Use the other version';
    $('useMine').classList.toggle('hidden', !!c.trashed);
  }
  async function resolve(fn) {
    ['keepBoth', 'useTheirs', 'useMine'].forEach(function (id) { $(id).disabled = true; });
    try {
      S.canvas.flush();
      var n = await fn(S.cur);
      if (n) { S.cur = n; reopen(); } else { closeNote(); showList(); }
    } catch (e) {
      $('conflictText').textContent = (e.code === 'offline' ? "You're offline. " : e.code === 'auth' ? 'Sign in first (tap the sync button at the top). ' : '') + 'Nothing has been changed.';
    }
    ['keepBoth', 'useTheirs', 'useMine'].forEach(function (id) { $(id).disabled = false; });
  }
  $('keepBoth').onclick = function () { resolve(sync.keepBoth); };
  $('useTheirs').onclick = function () { resolve(sync.useTheirs); };
  $('useMine').onclick = function () { resolve(sync.useMine); };

  // Undo / redo (buttons, and Ctrl+Z / Ctrl+Y on a keyboard)
  $('undoBtn').onclick = function () { S.canvas.undo(); };
  $('redoBtn').onclick = function () { S.canvas.redo(); };
  document.addEventListener('keydown', function (e) {
    if (S.view !== 'note' || !(e.ctrlKey || e.metaKey) || document.activeElement === $('noteTitle')) return;
    if (document.activeElement && document.activeElement.classList.contains('ink-textedit')) return; // its own undo while writing
    var k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); S.canvas.undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); S.canvas.redo(); }
  });

  // ---------- Tools: type, pen (five brushes), erase, lasso, nudge, fill, move text; layers ----------
  // ---------- Home-made pen tips, line styles and fill patterns ("my styles"), kept on this device ----------
  var MYSTYLES = [];
  try { MYSTYLES = JSON.parse(localStorage.getItem('qn-styles') || '[]') || []; } catch (e) { MYSTYLES = []; }
  window.QNInk.addDefs(MYSTYLES);
  var GONE = {}; // styles deleted here (id → when), so Drive does not bring them back
  try { GONE = JSON.parse(localStorage.getItem('qn-styles-gone') || '{}') || {}; } catch (e) {}
  // (3.37, #91) A home-made tip's spacing, right in the pen card, and spacing that follows the pen's pressure.
  function tipDef(id) { return id ? MYSTYLES.filter(function (d) { return d.id === id && d.k === 'tip'; })[0] : null; }
  function tipSpacing(id) {
    var d = tipDef(id); if (!d) return '';
    return '<div class="grp"><label class="oslider">Spacing<input type="range" min="5" max="150" value="' + Math.round((d.sp || 0.25) * 100) + '" data-tipsp></label>' +
      chip('Spacing follows pressure', 'data-tipspp title="Press lightly for gaps, harder for a close, dense line. With the pen\u2019s tilt set to change size, tilting changes the spacing too."', !!d.spp) +
      chip('Spacing follows tilt', 'data-tipspt title="(3.70, #91) With a pen: held upright the stamps sit closer, tilted flat they spread out. Each line drawn this way keeps the pen\u2019s tilt at every point."', !!d.spt) + '</div>';
  }
  document.addEventListener('input', function (e) {
    if (e.target.dataset.tipsp == null) return;
    var d = tipDef(INKOPT.pen.cs); if (!d) return;
    d.sp = +e.target.value / 100; window.QNInk.addDefs([d]);
    if (S.canvas && S.canvas.ink) S.canvas.ink().redraw();
  });
  document.addEventListener('change', function (e) { if (e.target.dataset.tipsp != null) saveStyles(); });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-tipspp], [data-tipspt]'); if (!b) return;
    var d = tipDef(INKOPT.pen.cs); if (!d) return;
    var k = b.dataset.tipspt != null ? 'spt' : 'spp'; // (3.70, #91) tilt as well as pressure
    d[k] = !d[k]; if (!d[k]) delete d[k]; b.setAttribute('aria-pressed', d[k] ? 'true' : 'false');
    window.QNInk.addDefs([d]); saveStyles(); if (S.canvas && S.canvas.ink) S.canvas.ink().redraw();
  });
  function saveStyles(noSync) {
    try { localStorage.setItem('qn-styles', JSON.stringify(MYSTYLES)); localStorage.setItem('qn-styles-gone', JSON.stringify(GONE)); } catch (e) { toast('Could not keep that style on this device.'); }
    if (!noSync) { clearTimeout(saveStyles.t); saveStyles.t = setTimeout(syncStyles, 3000); }
  }
  // Your styles also live in Drive (Serendipity's main folder › .serendipity › styles.json), so every device has them.
  // Each style carries u (when it was last saved): the newer one wins; deleted ones stay deleted.
  async function syncStyles() {
    if (Drive.demo || !Drive.signedIn() || !navigator.onLine || !sync.root()) return;
    try {
      var dir = await Drive.markedFolder('.serendipity', sync.root(), 'qnSettings');
      var f = await Drive.findExact('styles.json', dir.id), remote = { styles: [], gone: {} };
      if (f) { try { remote = JSON.parse(await Drive.readText(f.id)) || remote; } catch (e) {} }
      var by = {}, changed = false, gone = Object.assign({}, remote.gone || {}, GONE);
      Object.keys(GONE).forEach(function (k) { if ((remote.gone || {})[k] > gone[k]) gone[k] = remote.gone[k]; });
      (remote.styles || []).concat(MYSTYLES).forEach(function (d) { if (!d || !d.id) return; var o = by[d.id]; if (!o || (d.u || 0) > (o.u || 0)) by[d.id] = d; });
      var merged = Object.keys(by).map(function (k) { return by[k]; }).filter(function (d) { return !(gone[d.id] && gone[d.id] >= (d.u || 0)); });
      var mine = JSON.stringify(MYSTYLES), theirs = JSON.stringify(remote.styles || []), now = JSON.stringify(merged);
      if (now !== mine || JSON.stringify(gone) !== JSON.stringify(GONE)) { MYSTYLES = merged; GONE = gone; window.QNInk.addDefs(MYSTYLES); saveStyles(true); changed = true; }
      if (now !== theirs || JSON.stringify(gone) !== JSON.stringify(remote.gone || {})) {
        var text = JSON.stringify({ v: 1, styles: merged, gone: gone });
        if (f) await Drive.saveText(f.id, text); else await Drive.create('styles.json', dir.id, text);
      }
      if (changed && S.canvas) S.canvas.ink().redraw();
    } catch (e) { /* tried again at the next change or start */ }
  }
  setTimeout(syncStyles, 8000);
  var DEFKIND = { tip: 'Pen tip', line: 'Line style', pat: 'Fill pattern' };
  function defPreview(d, big) { // a little picture of a style, for the cards
    var I = window.QNInk, inner = d.items.map(function (p) { return I.itemSvg(d.k === 'pat' ? p : Object.assign({}, p, { c: 'currentColor' })); }).join('');
    if (d.k === 'tip') return '<svg viewBox="-60 -60 120 120" width="22" height="22" style="color:var(--ink)">' + inner + '</svg>';
    if (d.k === 'line') return '<svg viewBox="-10 -60 420 120" width="46" height="14" style="color:var(--ink)">' + inner + '</svg>';
    var pid = 'pp-' + d.id + (big ? 'b' : '');
    return '<svg viewBox="0 0 30 30" width="22" height="22"><defs>' + I.patternDef(Object.assign({}, d, { sz: 12 }), pid) + '</defs><rect width="30" height="30" rx="5" fill="url(#' + pid + ')" stroke="var(--rule)"/></svg>';
  }
  function styleChips(kind, cur, attr) { // the row in a tool's card: Plain, each style, and + new / Edit
    var kinds = kind === 'pen' ? ['tip', 'line'] : ['pat'];
    var mine = MYSTYLES.filter(function (d) { return kinds.indexOf(d.k) > -1; });
    var curDef = cur && mine.filter(function (d) { return d.id === cur; })[0];
    return chip('Plain', attr + '=""', !curDef) +
      mine.map(function (d) { return chip(defPreview(d), attr + '="' + esc(d.id) + '" title="' + esc(d.name || DEFKIND[d.k]) + '"', d.id === cur); }).join('') +
      (curDef ? chip('Edit', 'data-editdef="' + esc(curDef.id) + '"') : '') +
      kinds.map(function (k) { return chip('+ ' + (k === 'tip' ? 'Tip' : k === 'line' ? 'Line' : 'Pattern'), 'data-newdef="' + k + '" title="Make your own ' + DEFKIND[k].toLowerCase() + '"'); }).join('');
  }
  // The style maker: a round box (tip), a long box (line: one repeat) or a square (pattern: one tile).
  function editStyle(kind, def) {
    var B = window.QNInk.BRUSH, I = window.QNInk;
    var st = def ? JSON.parse(JSON.stringify(def)) : { id: 'd' + Math.random().toString(36).slice(2, 9), k: kind, name: '', items: [], rot: kind === 'tip' ? 0 : undefined, sp: kind === 'tip' ? 0.25 : undefined, sz: kind === 'pat' ? 48 : undefined };
    kind = st.k;
    var vb = kind === 'tip' ? [-50, -50, 100, 100] : kind === 'line' ? [0, -50, 400, 100] : [0, 0, 100, 100];
    var pen = { b: INKOPT.pen.b === 'highlighter' ? 'pen' : INKOPT.pen.b, s: kind === 'tip' ? 14 : kind === 'line' ? 8 : 6, c: kind === 'pat' ? (INKOPT.pen.c || 'ink') : 'ink', erase: false };
    var undo = [];
    var guide = kind === 'tip' ? '<circle r="50" fill="none" stroke="var(--rule)" stroke-width="0.4" stroke-dasharray="2 2"/><path d="M-50 0H50M0 -50V50" stroke="var(--rule)" stroke-width="0.2"/>'
      : kind === 'line' ? '<path d="M0 0H400" stroke="var(--rule)" stroke-width="0.8" stroke-dasharray="5 5"/><path d="M0 -50V50M400 -50V50" stroke="var(--accent)" stroke-width="1"/>'
      : '<rect width="100" height="100" fill="none" stroke="var(--rule)" stroke-width="0.4" stroke-dasharray="2 2"/>';
    var html = '<h2>' + (def ? 'Edit ' : 'New ') + DEFKIND[kind].toLowerCase() + '</h2>' +
      '<p>' + (kind === 'tip' ? 'Draw the shape of the tip in the circle. It is stamped along every line, in the pen’s colour.'
        : kind === 'line' ? 'Draw one stretch of the line between the two marks. It repeats along every line you draw, bending with it, in the pen’s colour.'
        : 'Draw one tile. It repeats in every direction (lines running off one edge come back on the other).') + '</p>' +
      '<div class="de-wrap"><svg id="deBox" class="de-box de-' + kind + '" viewBox="' + vb.join(' ') + '">' + guide + '<g id="deInk"></g></svg>' +
      (kind === 'pat' ? '<svg id="dePrev" class="de-prev" viewBox="0 0 120 120"></svg>' : '') + '</div>' +
      '<div class="de-tools">' + Object.keys(B).filter(function (k) { return k !== 'highlighter'; }).map(function (k) { return chip(B[k].label, 'data-act="brush" data-v="' + k + '"', pen.b === k); }).join('') +
      chip('Rub out', 'data-act="rub"', false) + '<button type="button" class="ochip" data-act="undo">Undo</button><button type="button" class="ochip" data-act="clear">Clear</button></div>' +
      '<label class="de-sl">Line size <input type="range" min="1" max="40" step="0.5" value="' + pen.s + '" id="deSize"></label>' +
      (kind === 'pat' ? '<div class="de-tools">' + SWATCH.map(function (c) { return '<button type="button" class="sw" data-act="col" data-v="' + c + '" style="background:' + (c === 'ink' ? 'var(--ink)' : c) + '" aria-label="Colour"' + (pen.c === c ? ' aria-pressed="true"' : '') + '></button>'; }).join('') + '</div>' +
        '<label class="de-sl">Tile size on the page <input type="range" min="12" max="200" value="' + st.sz + '" id="deTile"></label>' : '') +
      (kind === 'tip' ? '<div class="de-tools">' + chip('Turns with the line', 'data-act="rot"', !!st.rot) + '</div>' +
        '<div class="de-tools"><span class="where">Pressing harder</span>' + chip('Makes it bigger', 'data-act="pm" data-v="size"', (st.pm || 'size') === 'size') +
          chip('Shows more of it', 'data-act="pm" data-v="reveal" title="The tip stays the same size; light pressure shows only its middle"', st.pm === 'reveal') +
          chip('Both', 'data-act="pm" data-v="both"', st.pm === 'both') + '</div>' +
        '<label class="de-sl">Spacing <input type="range" min="5" max="150" value="' + Math.round((st.sp || 0.25) * 100) + '" id="deSp"></label>' : '') +
      '<label class="de-sl">Name <input type="text" id="deName" maxlength="40" value="' + esc(st.name || '') + '" placeholder="' + DEFKIND[kind] + '"></label>' +
      '<div class="row"><button class="primary" type="button" data-act="save">Save</button>' + (def ? '<button type="button" data-act="saveas">Save as new</button>' : '') +
      '<button type="button" data-act="close">Cancel</button>' + (def ? '<button type="button" class="danger" data-act="del">Delete</button>' : '') + '</div>';
    openSheet(html, function (act, b) {
      if (act === 'brush') { pen.b = b.dataset.v; mark(b); pen.erase = false; var rb = $('sheet').querySelector('[data-act="rub"]'); if (rb) rb.setAttribute('aria-pressed', 'false'); return; } // a pen: back to drawing
      if (act === 'col') { pen.c = b.dataset.v; mark(b); return; }
      if (act === 'rub') { pen.erase = !pen.erase; b.setAttribute('aria-pressed', pen.erase); return; }
      if (act === 'pm') { st.pm = b.dataset.v; mark(b); return; }
      if (act === 'rot') { st.rot = st.rot ? 0 : 1; b.setAttribute('aria-pressed', !!st.rot); return; }
      if (act === 'undo') { if (undo.length) { st.items = undo.pop(); draw(); } return; }
      if (act === 'clear') { if (st.items.length) { undo.push(st.items.slice()); st.items = []; draw(); } return; }
      if (act === 'del') {
        MYSTYLES = MYSTYLES.filter(function (d) { return d.id !== st.id; }); GONE[st.id] = Date.now(); saveStyles();
        if (INKOPT.pen.cs === st.id) delete INKOPT.pen.cs; if (INKOPT.fill.pt === st.id) delete INKOPT.fill.pt;
        applyInk(); savePref(); closeSheet(); setTool(PREF.tool);
        toast('Deleted. Drawings that use it keep their own copy.'); return;
      }
      if (act === 'save' || act === 'saveas') {
        if (!st.items.length) { toast('Draw something first.'); return; }
        st.name = $('deName').value.trim();
        if (act === 'saveas') { st = JSON.parse(JSON.stringify(st)); st.id = 'd' + Math.random().toString(36).slice(2, 9); if (st.name && def && st.name === def.name) st.name += ' 2'; }
        st.u = Date.now();
        var i = MYSTYLES.findIndex(function (d) { return d.id === st.id; });
        if (i > -1) MYSTYLES[i] = st; else MYSTYLES.push(st);
        saveStyles(); I.addDefs([st]);
        if (kind === 'pat') INKOPT.fill.pt = st.id; else INKOPT.pen.cs = st.id;
        applyInk(); savePref(); closeSheet();
        if (S.canvas) S.canvas.ink().redraw();
        setTool(kind === 'pat' ? 'fill' : 'pen');
        toast(act === 'saveas' ? 'Saved as a new ' + DEFKIND[kind].toLowerCase() : 'Saved'); return;
      }
    });
    function mark(b) { Array.prototype.forEach.call(b.parentNode.querySelectorAll('[data-act="' + b.dataset.act + '"]'), function (x) { x.setAttribute('aria-pressed', x === b); }); }
    var box = $('deBox'), ink = $('deInk'), prev = $('dePrev');
    function draw() {
      ink.innerHTML = st.items.map(function (p) { return I.itemSvg(p); }).join('');
      if (prev) prev.innerHTML = '<defs>' + I.patternDef(Object.assign({}, st, { sz: 40 }), 'dep-' + st.id) + '</defs><rect width="120" height="120" rx="8" fill="url(#dep-' + st.id + ')" stroke="var(--rule)"/>';
    }
    draw();
    var tileIn = $('deTile'); if (tileIn) tileIn.oninput = function () { st.sz = +tileIn.value; };
    var spIn = $('deSp'); if (spIn) spIn.oninput = function () { st.sp = +spIn.value / 100; };
    $('deSize').oninput = function () { pen.s = +this.value; };
    var cur = null;
    function at(e) { var m = box.getScreenCTM().inverse(), pt = box.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY; pt = pt.matrixTransform(m); return [pt.x, pt.y]; }
    function perUnit() { return box.getBoundingClientRect().width / vb[2]; }
    function rubAt(p) {
      var r = 12 / perUnit(), before = st.items.length;
      var keep = st.items.filter(function (it) { return !it.p.some(function (q) { return Math.hypot(q[0] - p[0], q[1] - p[1]) < r + I.widthOf(it) / 2; }); });
      if (keep.length !== before) { undo.push(st.items); st.items = keep; draw(); }
    }
    box.addEventListener('pointerdown', function (e) {
      e.preventDefault(); try { box.setPointerCapture(e.pointerId); } catch (er) {}
      var p = at(e);
      if (pen.erase) { cur = { rub: true }; rubAt(p); return; }
      var isPen = e.pointerType === 'pen';
      cur = { id: 's' + Math.random().toString(36).slice(2, 8), t: 's', b: pen.b, c: pen.c, s: pen.s / perUnit(), o: 1, p: [[p[0], p[1], isPen ? e.pressure || 0.5 : 0.5]] };
      if (isPen) cur.f = 1;
      undo.push(st.items.slice()); st.items = st.items.concat([cur]); draw();
    });
    box.addEventListener('pointermove', function (e) {
      if (!cur) return;
      var p = at(e);
      if (cur.rub) { rubAt(p); return; }
      // A fresh copy each move: the drawing code keeps each line's outline, so the same line growing kept its first dot.
      var nx = Object.assign({}, cur, { p: cur.p.concat([[p[0], p[1], cur.f ? e.pressure || 0.5 : 0.5]]) }), ix = st.items.indexOf(cur);
      if (ix > -1) st.items[ix] = nx; cur = nx; draw();
    });
    var end = function () { cur = null; };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  }

  var SWATCH = ['ink', '#5f6368', '#c0392b', '#d9822b', '#f2c94c', '#2f855a', '#00796b', '#2b6cb0', '#7e57c2', '#e91e63', '#ffffff'];
  // (3.46, #190) Colour palettes, the recent colours and the eyedropper. Kept on this device (PREF.pal), never in a note:
  // sel: the palette showing in the Colours card; mine: the user's own palettes ({ id, name, c: [#rrggbb…] }); rec: recent colours, newest first.
  var PALETTES = [['basic', 'Basic', SWATCH],
    ['pastel', 'Pastel', ['#f8c8c8', '#fbd9b5', '#fdf0b0', '#c9e8c5', '#bfe3e0', '#c3d9f2', '#d9ccf0', '#f6c6dc', '#e5e0d8', '#ffffff']],
    ['earth', 'Earth', ['#3e2f23', '#6b4a2f', '#9c6b3f', '#c89b5c', '#d9c28f', '#7a8450', '#4f6b4a', '#2f4a45', '#8a4f44', '#b86b4b']],
    ['vivid', 'Vivid', ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#00acc1', '#1e88e5', '#5e35b1', '#d81b60', '#000000', '#ffffff']],
    ['grey', 'Greys', ['#000000', '#212121', '#424242', '#616161', '#757575', '#9e9e9e', '#bdbdbd', '#e0e0e0', '#f5f5f5', '#ffffff']]];
  function palState() {
    var P = PREF.pal; if (!P || typeof P !== 'object') P = PREF.pal = {};
    if (!Array.isArray(P.mine)) P.mine = [];
    if (!Array.isArray(P.rec)) P.rec = [];
    if (typeof P.sel !== 'string') P.sel = 'basic';
    return P;
  }
  function hexOk(c) { return /^#[0-9a-f]{6}$/i.test(c || ''); }
  function noteColour(c) { // a colour was just used: first in the recent row (savePref follows where this is called)
    if (!hexOk(c)) return; c = c.toLowerCase();
    var P = palState(); P.rec = [c].concat(P.rec.filter(function (x) { return x !== c; })).slice(0, 12);
  }
  // The browser's own eyedropper (Chrome and Edge on a computer; not on Android or Firefox, where the button is left out).
  function eyedrop(done) {
    if (!window.EyeDropper) return;
    try { new window.EyeDropper().open().then(function (r) { if (r && hexOk(r.sRGBHex)) done(r.sRGBHex.toLowerCase()); }, function () {}); } catch (e) {}
  }
  function eyeBtn(attr) { return window.EyeDropper ? '<button type="button" class="swatch eyed" ' + attr + ' aria-label="Pick a colour from the screen" title="Pick a colour from the screen">' + icon('pipette') + '</button>' : ''; }
  var INKOPT = { guide: { snap: true }, pen: { b: 'pen', c: 'ink', s: 3, o: 1 }, erase: { m: 'stroke', s: 14 }, nudge: { m: 'nudge', r: 48, k: 0.8 }, fill: { m: 'lasso', c: '#f2c94c', o: 1 },
    lasso: { m: 'most', how: 'loop', sc: 'all' }, curve: { k: 'bspline', how: 'points' }, vector: { m: 'curve', k: 'bezier', how: 'points' }, artboard: { m: 'mid' }, snap: { on: false, n: true, e: true, c: true, g: true, gd: true }, text: { font: '"Google Sans", Roboto, system-ui, sans-serif', fs: 32, c: 'ink', o: 1 } };
  (function migrate() { // settings saved by earlier versions
    if (typeof PREF.pal === 'string') { PREF.palLay = PREF.palLay || PREF.pal; delete PREF.pal; } // (3.78.1) 3.75 to 3.78 kept the palette's layout where the colour palettes are
    if (!PREF.shelfSeen) { PREF.shelfSeen = true; PREF.palLay = 'shelves'; } // (3.79) shelves are the way now; the old palettes are still in Settings › Look › Palette
    if (!PREF.penShelf) { // (3.83) My pens is the Pen's second shelf: what was arranged, pinned, moved or resized for the shelves after it moves along
      PREF.penShelf = 1; var ps = PREF.shelf, po = ps && ps.order && ps.order.pen;
      if (ps && !(Array.isArray(po) && po.length > 4)) {
        if (Array.isArray(po) && po.length) po.splice(1, 0, { n: 'My pens', k: ['rp:*', 'rpsave'] });
        Object.keys(ps.dev || {}).forEach(function (d) { var a = ps.dev[d] && ps.dev[d].pen; if (a) ['w', 'h', 'pin', 'at'].forEach(function (f) { if (!a[f]) return; var b = {}; Object.keys(a[f]).forEach(function (i) { b[+i ? +i + 1 : 0] = a[f][i]; }); a[f] = b; }); });
      }
    }
    if (!PREF.abShelf) { // (3.87) Size and background is the Artboard tool's second shelf: what was kept for On this page moves along
      PREF.abShelf = 1; var as = PREF.shelf, ao = as && as.order && as.order.artboard;
      if (as) {
        if (Array.isArray(ao) && ao.length) ao.splice(1, 0, { n: 'Size and background', k: ['abs:*', '#ab.w', '#ab.h', 'abturn', 'abgrow:0', 'abgrow:1', 'abbg:*', '@ab'] });
        Object.keys(as.dev || {}).forEach(function (d) { var a = as.dev[d] && as.dev[d].artboard; if (a) ['w', 'h', 'pin', 'at'].forEach(function (f) { if (!a[f]) return; var b = {}; Object.keys(a[f]).forEach(function (i) { b[+i ? +i + 1 : 0] = a[f][i]; }); a[f] = b; }); });
      }
    }
    if (PREF.ink) { Object.keys(INKOPT).forEach(function (k) { Object.assign(INKOPT[k], PREF.ink[k] || {}); }); }
    else if (PREF.pen) { INKOPT.pen.c = PREF.pen.c || 'ink'; INKOPT.pen.s = PREF.pen.s || 3; }
    if (PREF.tool === 'highlighter') { PREF.tool = 'pen'; INKOPT.pen.b = 'highlighter'; INKOPT.pen.c = PREF.hl || '#f2c94c'; INKOPT.pen.o = 1; }
    if (PREF.tool === 'eraser') PREF.tool = 'erase';
    // 3.27: the Hand and Text are two tools now ('hand' moves around, 'type' types). The old Hand was 'type'.
    if (!PREF.hand2) {
      PREF.hand2 = 1;
      if (PREF.tool === 'type') PREF.tool = 'hand';
      if (PREF.toolOrder && PREF.toolOrder.indexOf('hand') < 0) { var ti = PREF.toolOrder.indexOf('type'); PREF.toolOrder.splice(ti < 0 ? 0 : ti, 0, 'hand'); }
    }
    // 3.42: the Curve tool goes next to the Pen in an order the user has set.
    if (PREF.toolOrder && PREF.toolOrder.indexOf('curve') < 0) { var pi0 = PREF.toolOrder.indexOf('pen'); PREF.toolOrder.splice(pi0 < 0 ? PREF.toolOrder.length : pi0 + 1, 0, 'curve'); }
    // 3.64: the Vector tool goes after the Curve tool in an order the user has set.
    if (PREF.toolOrder && PREF.toolOrder.indexOf('vector') < 0) { var cu0 = PREF.toolOrder.indexOf('curve'); PREF.toolOrder.splice(cu0 < 0 ? PREF.toolOrder.length : cu0 + 1, 0, 'vector'); }
    // 3.52 (#145): the Artboard tool goes after Guides in an order the user has set.
    if (PREF.toolOrder && PREF.toolOrder.indexOf('artboard') < 0) { var gi0 = PREF.toolOrder.indexOf('guide'); PREF.toolOrder.splice(gi0 < 0 ? PREF.toolOrder.length : gi0 + 1, 0, 'artboard'); }
    // 3.57: Transcribe goes after Voice in an order the user has set.
    if (PREF.toolOrder && PREF.toolOrder.indexOf('transcribe') < 0) { var vi0 = PREF.toolOrder.indexOf('voice'); PREF.toolOrder.splice(vi0 < 0 ? PREF.toolOrder.length : vi0 + 1, 0, 'transcribe'); }
    // 3.67: the Curve tool is folded into the Vector tool (its Curve sub-tool makes every kind, its Nodes edits every kind).
    // Settings › Tools › Separate Curve tool brings the old one back on the rail.
    if (!PREF.fold367) {
      PREF.fold367 = 1;
      var wasCurve = PREF.tool === 'curve' || PREF.picked === 'curve';
      if (wasCurve) { PREF.tool = 'vector'; INKOPT.vector.m = 'curve'; INKOPT.vector.k = INKOPT.curve.k || 'bspline'; }
      else if (!INKOPT.vector.m || INKOPT.vector.m === 'pen') { INKOPT.vector.m = 'curve'; INKOPT.vector.k = 'bezier'; }
      if (!INKOPT.vector.k) INKOPT.vector.k = 'bezier';
      INKOPT.vector.how = wasCurve ? (INKOPT.curve.how || 'points') : 'points';
    }
    if (INKOPT.vector.m === 'pen') INKOPT.vector.m = 'curve';
    if (PREF.tool === 'curve' && !PREF.curveRail) { PREF.tool = 'vector'; INKOPT.vector.m = 'curve'; }
    if (PREF.picked === 'curve' && !PREF.curveRail) PREF.picked = 'vector'; // the tool a note opens with
    if (PREF.recent && !PREF.curveRail) PREF.recent = PREF.recent.map(function (t) { return t === 'curve' ? 'vector' : t; }).filter(function (t, i, a) { return a.indexOf(t) === i; });
    PREF.ink = INKOPT;
  })();
  // (3.38) Sliders: the new value reaches the pen once per frame and is stored when the slider is let go.
  var inkRaf = 0, inkQuick = false, prefT = 0;
  function inkSoon(quick) {
    inkQuick = inkQuick || !!quick;
    if (!inkRaf) inkRaf = requestAnimationFrame(function () { inkRaf = 0; applyInk(); if (inkQuick) updatePenQuick(); inkQuick = false; });
    clearTimeout(prefT); prefT = setTimeout(savePref, 400);
  }
  function applyInk() { if (S.canvas) Object.keys(INKOPT).forEach(function (k) { S.canvas.ink().opts(k, INKOPT[k]); }); rpMark(); }
  // (3.28, #80) The Text tool's card: a short set of text tools in three parts, Letters, Paragraph and Spacing (like
  // Affinity's Character and Paragraph panels, kept small). It works on the box being typed in, or the one typed in last.
  // (3.35) Paper: sticky notes, index cards, sheets and cardboard on the page; the Text card adds them and turns the
  // text box in use into one (or back into plain text).
  var PAPERS = [['sticky', 'Sticky'], ['card', 'Card'], ['sheet', 'Sheet'], ['kraft', 'Cardboard']];
  var STICKY_C = ['#ffe680', '#ffc2d1', '#bfe3ff', '#c8efb0', '#ffd3a0', '#ddd0ff'];
  // (3.92, #306) Colours for cards and notes: any palette of the Colours card in place of the six (P.card: its id, 'paper' the
  // six), and My colours (P.cards), which always show. On this device, in PREF.pal like the palettes.
  function cardPals() { var hx = function (l) { return l.map(function (c) { return String(c).toLowerCase(); }).filter(hexOk); }; return [{ id: 'paper', name: 'Paper colours', c: STICKY_C }].concat(PALETTES.map(function (p) { return { id: p[0], name: p[1], c: hx(p[2]) }; }), palState().mine.map(function (m) { return { id: m.id, name: m.name, c: hx(m.c), own: m }; })); }
  function cardPal() { var L = cardPals(), id = palState().card; return L.filter(function (p) { return p.id === id; })[0] || L[0]; }
  function cardMine() { var P = palState(); if (!Array.isArray(P.cards)) P.cards = []; return P.cards = P.cards.filter(hexOk); }
  function cardPalPick(b, done) { // the list of palettes
    var cur = cardPal().id;
    popAt(b, cardPals().map(function (p) { return '<button type="button" class="palrow" data-v="' + esc(p.id) + '" aria-pressed="' + (p.id === cur) + '"><span>' + esc(p.name) + '</span><i>' + (p.c.length ? p.c.slice(0, 12).map(function (c) { return '<b style="background:' + c + '"></b>'; }).join('') : '') + '</i></button>'; }).join('') + '<button type="button" data-v="__new">+ New palette</button>', function (x) {
      $('pop').classList.add('hidden'); if (x.dataset.v === '__new') { paletteSheet(null, function (np) { palState().card = np.id; savePref(); done(); }); return; }
      palState().card = x.dataset.v; savePref(); done();
    });
  }
  function cardKeep(own, get, set) { // + : a colour chosen in the Colours card goes on the card and stays in the row; choosing on changes that one
    var L = own || cardMine(), at = -1, cur = get(); if (L.length >= 40) { toast('40 colours is the most there can be. Hold one to remove it.'); return null; }
    return { k: own ? 'cr:addp' : 'cr:add', get: function () { return cur; }, set: function (c, done) {
      if (c === 'ink') c = '#2b2723'; if (!hexOk(c)) return; c = cur = c.toLowerCase();
      if (done) { L = own || cardMine(); var i = L.indexOf(c); if (i < 0) { if (at >= 0 && at < L.length) L[at] = c; else at = L.push(c) - 1; } else if (i !== at && at >= 0) { L.splice(at, 1); at = -1; } savePref(); }
      set(c, done);
    } };
  }
  function cardMineGone(id) { // held: out of My colours
    var L = cardMine(), i = L.indexOf(id); if (i < 0) return; L.splice(i, 1); savePref(); cardShow();
    toast('Colour removed', 'Undo', function () { cardMine().splice(i, 0, id); savePref(); cardShow(); }, 7000);
  }
  function cardShow() { var cp = document.querySelector('.tl-colpop'); if (cp && S.cpT && S.cpT.hl) fillColourPop(cp); if (S.canvas && S.canvas.lineage && S.canvas.lineage()) S.canvas.linRowDraw(); else if (/^(paper|link)$/.test(PREF.tool) && $('tools').classList.contains('opts')) setTool(PREF.tool); }
  function paperCard() {
    var G = function (x) { return '<div class="grp">' + x + '</div>'; };
    var cur = S.canvas && S.canvas.paperOf ? S.canvas.paperOf() : null;
    var h = '<div class="olabel">Paper</div>' + G('<span class="olab2">Add</span>' + PAPERS.map(function (p) { return '<button type="button" class="ochip" data-pnew="' + p[0] + '">' + p[1] + '</button>'; }).join(''));
    if (cur) h += G('<span class="olab2">This one</span><button type="button" class="ochip" data-pset="" aria-pressed="' + !cur.st + '">Plain</button>' + PAPERS.map(function (p) { return '<button type="button" class="ochip" data-pset="' + p[0] + '" aria-pressed="' + (cur.st === p[0]) + '">' + p[1] + '</button>'; }).join(''));
    var col = cur && cur.st === 'sticky' ? (cur.sc || STICKY_C[0]) : (PREF.stickyC || STICKY_C[0]);
    h += G('<span class="olab2">Sticky</span>' + [STICKY_C[0]].concat(cardPal().c, cardMine()).filter(function (c, i, a) { return a.indexOf(c) === i; }).map(function (c) { return '<button type="button" class="ochip sw-paper" data-pcol="' + c + '"' + (cardMine().indexOf(c) >= 0 ? ' data-myc="' + c + '"' : '') + ' aria-pressed="' + (col === c) + '" aria-label="' + (c === STICKY_C[0] ? 'Default colour" title="Default colour' : 'Sticky colour') + '" style="--pc:' + c + ';background:' + c + ';width:30px;min-width:30px;padding:0"></button>'; }).join('') +
      '<button type="button" class="ochip" data-pcadd aria-label="Add to My colours" title="Add to My colours">+</button><button type="button" class="ochip" data-pcpal aria-label="Palette: ' + esc(cardPal().name) + '" title="Palette: ' + esc(cardPal().name) + '">' + esc(cardPal().name) + ' \u25be</button>');
    return h;
  }
  // (3.57, #221) The Text card holds only text tools, in two parts like Affinity's panels: Character (letters) and
  // Paragraph. Paper (sticky notes, cards, sheets, cardboard) lives in the Paper tool (and the Connect card). With no
  // text box in use the tools still show, dimmed, with a hint.
  function textCard() {
    var G = function (x) { return '<div class="grp">' + x + '</div>'; };
    var tt = S.canvas && S.canvas.textTarget && S.canvas.textTarget(), ed = tt && tt.ed, dim = !tt;
    function on(f) { if (!ed) return false; try { return FMT_STATE[f] ? FMT_STATE[f](ed) : false; } catch (e) { return false; } }
    function act(o) { try { return !!ed && ed.isActive(o.n || o, o.a); } catch (e) { return false; } }
    function tc(f, label, name, pressed) { return '<button type="button" class="ochip' + (dim ? ' dim' : '') + '" data-tf="' + f + '" aria-label="' + name + '" title="' + name + '" aria-pressed="' + !!pressed + '"' + (dim ? ' aria-disabled="true"' : '') + '>' + label + '</button>'; }
    function ch(attr, v, label, pressed) { return '<button type="button" class="ochip' + (dim ? ' dim' : '') + '" ' + attr + '="' + v + '" aria-pressed="' + !!pressed + '"' + (dim ? ' aria-disabled="true"' : '') + '>' + label + '</button>'; }
    var ts = ed ? ed.getAttributes('textStyle') : {}, ff = ts.fontFamily || '', fn = (allFonts().filter(function (x) { return x[0] === ff; })[0] || ['', 'Sans'])[1].replace(' (standard)', '');
    var fs = ed ? fontSizeOf(ed, ts) : 17, ls = (tt && tt.ls) || 1.55, ps = !tt || tt.ps == null ? 0.35 : tt.ps, tk = (tt && tt.tk) || 0;
    var h = [3, 4, 5, 6].map(function (l) { return act({ n: 'heading', a: { level: l } }); }), cb = act('codeBlock'), just = act({ n: { textAlign: 'justify' } });
    var para = !on('h1') && !on('h2') && h.indexOf(true) < 0 && !on('quote') && !cb;
    return (dim ? G(HINT('Double tap a text box (or empty space for new text): these tools then change it.')) : '') +
      '<div class="olabel">Character</div>' +
      G(tc('font', '<span style="font-family:' + esc(ff || 'var(--font)') + '">' + esc(fn) + '</span> ▾', 'Font') + tc('size', fs + ' ▾', 'Size')) +
      G(tc('bold', '<b>B</b>', 'Bold', on('bold')) + tc('italic', '<i style="font-family:Georgia,serif">I</i>', 'Italic', on('italic')) + tc('underline', '<u>U</u>', 'Underline', on('underline')) + tc('strike', '<s>S</s>', 'Strikethrough', on('strike')) +
        tc('sup', 'x<sup style="font-size:.6em">2</sup>', 'Superscript', on('sup')) + tc('sub', 'x<sub style="font-size:.6em">2</sub>', 'Subscript', on('sub')) + // (3.73)
        tc('color', '<span style="font-weight:700;border-bottom:3px solid #c0392b">A</span>', 'Text colour') + tc('highlight', '<span style="display:inline-block;width:14px;height:14px;border-radius:50%;background:#fde68a;vertical-align:middle"></span>', 'Highlight', on('highlight'))) +
      G('<span class="olab2">Letter spacing</span>' + [[-0.02, 'Tight'], [0, 'Normal'], [0.05, 'Wide'], [0.12, 'Wider']].map(function (o) { return ch('data-ttk', o[0], o[1], Math.abs(tk - o[0]) < 0.001); }).join('')) +
      G(tc('link', '<span style="text-decoration:underline;color:var(--accent)">Link</span>', 'Link (on the words picked)', !!ed && act('link')) + tc('image', 'Picture', 'Picture or file (at the cursor, on the page, beside the text)')) + // (3.71, #145) the formatting bar's Link and Picture here too
      G(tc('clear', 'Clear formatting', 'Clear formatting') + tc('collect', '＋ Collect the words picked', 'Collect the words picked (passages from several cards, made into one card)')) +
      '<div class="olabel">Paragraph</div>' +
      G(tc('para', 'Body', 'Body text', para) + tc('h1', 'H1', 'Heading', on('h1')) + tc('h2', 'H2', 'Subheading', on('h2')) + tc('h3', 'H3', 'Small heading', h[0]) + tc('h4', 'H4', 'Heading 4', h[1]) + tc('h5', 'H5', 'Heading 5', h[2]) + tc('h6', 'H6', 'Heading 6', h[3]) + tc('quote', '❝', 'Quote', on('quote')) + tc('code', '{ }', 'Code', cb) + tc('table', 'Table ▾', 'Table: add one, or add and take away rows and columns', on('table'))) + // (3.73)
      G(tc('left', '⇤', 'Align left', !!ed && !on('center') && !on('right') && !just) + tc('center', '↔', 'Centre', on('center')) + tc('right', '⇥', 'Align right', on('right')) + tc('justify', '☰', 'Justify', just)) +
      G(tc('bullet', '•≡', 'Bulleted list', on('bullet')) + tc('ordered', '1.', 'Numbered list', on('ordered')) + tc('task', '☑', 'Checklist', on('task')) + tc('outdent', '⇠', 'Less indent') + tc('indent', '⇢', 'More indent')) +
      G('<span class="olab2">Line spacing</span>' + [[1.2, 'Tight'], [1.55, 'Normal'], [1.9, 'Airy'], [2.3, 'Double']].map(function (o) { return ch('data-tls', o[0], o[1], Math.abs(ls - o[0]) < 0.01); }).join('')) +
      G('<span class="olab2">Space between paragraphs</span>' + [[0, 'None'], [0.35, 'Small'], [0.8, 'Medium'], [1.4, 'Big']].map(function (o) { return ch('data-tps', o[0], o[1], Math.abs(ps - o[0]) < 0.01); }).join('')) +
      (dim ? '' : G(HINT(tt.typing ? 'Changes the words picked, or the line you are on. Spacing: this whole box.' : 'Not typing now: character changes go on the whole box; paragraph changes on the line typed in last.')));
  }
  function chip(label, attr, on) { return '<button type="button" class="ochip" ' + attr + ' aria-pressed="' + !!on + '">' + label + '</button>'; }
  function swatches(cur, key) {
    var known = SWATCH.indexOf(cur) > -1;
    return SWATCH.map(function (c) {
      return '<button class="swatch" type="button" data-sw="' + key + '" data-c="' + c + '" style="background:' + (c === 'ink' ? 'var(--ink)' : c) + '" aria-label="Colour ' + c + '" aria-pressed="' + (cur === c) + '"></button>';
    }).join('') + '<button type="button" class="swatch custom" data-anyc="' + key + '" data-cur="' + cur + '" aria-label="Any colour (opens Colours)" aria-pressed="' + !known + '" style="background:' + (known ? 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)' : cur) + '"></button>' + eyeBtn('data-eyek="' + key + '"');
  }
  // (3.45.2, #210) The Space key held down (to move the page with a pen or mouse), and a test box in Settings that shows which pen button the app sees.
  (function () {
    var typing = function (t) { return t && t.closest && t.closest('input, textarea, select, [contenteditable="true"], .ProseMirror'); };
    window.addEventListener('keydown', function (e) {
      if (e.code !== 'Space' || typing(e.target) || !S.canvas) return;
      if ((PREF.padKey == null ? 'space' : PREF.padKey) !== 'space') return;
      S.spaceDown = true; e.preventDefault(); // (a focused button would otherwise be pressed by the Space key)
    }, true);
    window.addEventListener('keyup', function (e) { if (e.code === 'Space') { if (S.spaceDown) e.preventDefault(); S.spaceDown = false; } }, true);
    window.addEventListener('blur', function () { S.spaceDown = false; });
    function probe(e) {
      var box = $('penProbe'); if (!box || !e.target.closest || !e.target.closest('#penProbe') || e.pointerType !== 'pen') return;
      var b = e.buttons, what = (b & 32) || e.button === 5 ? 'the eraser end' : (b & 2) ? 'pen button 1' : (b & 4) ? 'pen button 2' : 'the pen tip only';
      box.textContent = 'The app sees: ' + what + ' (buttons code ' + b + ', button ' + e.button + ')';
    }
    document.addEventListener('pointerdown', probe, true); document.addEventListener('pointermove', probe, true);
  })();
  var PENACT = [['none', 'Nothing'], ['erase', 'Erases while held'], ['pan', 'Moves the page'], ['undo', 'Undo']];
  function penSet() {
    var pick = function (act, key, cur, list) { return '<div class="pick" style="margin:0">' + list.map(function (o) { var on = cur === o[0]; return '<button type="button" data-act="' + act + '" data-key="' + key + '" data-v="' + o[0] + '" aria-pressed="' + on + '">' + (on ? '◉ ' : '○ ') + o[1] + '</button>'; }).join('') + '</div>'; };
    return '<div class="set"><b>Pen tablet, pen buttons and keyboard</b>' +
      '<p>Hold a key while dragging with the pen (or the mouse) to move the page. If your tablet driver can make a pen button press a key, that button works too.</p>' +
      pick('penset', 'padKey', PREF.padKey == null ? 'space' : PREF.padKey, [['space', 'Space'], ['alt', 'Alt'], ['ctrl', 'Ctrl'], ['shift', 'Shift'], ['', 'No key']]) +
      '<p style="margin-top:12px !important">Pen button 1 (the barrel or right-click button):</p>' + pick('penset', 'penBtn1', PREF.penBtn1 || 'none', PENACT) +
      '<p style="margin-top:12px !important">Pen button 2 (the middle-click button):</p>' + pick('penset', 'penBtn2', PREF.penBtn2 || 'none', PENACT) +
      '<p style="margin-top:12px !important">The pen\'s eraser end:</p>' + pick('penset', 'penEraser', PREF.penEraser || 'erase', PENACT) +
      '<div id="penProbe" style="margin-top:12px;padding:14px;border:1px dashed var(--rule);border-radius:8px;touch-action:none">Test box: touch here with the pen, holding a button or using the eraser end, to see which one the app sees.</div></div>';
  }
  // (3.46, #176) The pressure curve as a graph: pressure of the pen across, what the line goes by up. Soft, Normal and Firm are drawn as they are;
  // drag either handle to make your own (Custom). Pen settings stay on this device, so nothing is saved in a note.
  var PC_FIT = { soft: [0, 0.15, 0.125, 0.525], normal: [0.33, 0.33, 0.67, 0.67], firm: [0.1, 0, 0.475, 0.05] }, PC_G = { soft: 0.55, normal: 1, firm: 1.8 };
  function pcHandles(pen) { return pen.pc === 'custom' && Array.isArray(pen.pcv) && pen.pcv.length === 4 ? pen.pcv : PC_FIT[pen.pc || 'normal'] || PC_FIT.normal; }
  function pcPath(pen) { // the curve, in the graph's own 120 × 120 space (the plot is 10…110 both ways, up is bigger)
    var X = function (x) { return (10 + x * 100).toFixed(1); }, Y = function (y) { return (110 - y * 100).toFixed(1); };
    if (pen.pc === 'custom' || !PC_G[pen.pc || 'normal'] || (pen.pc || 'normal') === 'normal') { var h = pcHandles(pen); return 'M10 110C' + X(h[0]) + ' ' + Y(h[1]) + ' ' + X(h[2]) + ' ' + Y(h[3]) + ' 110 10'; }
    var g = PC_G[pen.pc], d = 'M10 110'; for (var i = 1; i <= 24; i++) d += 'L' + X(i / 24) + ' ' + Y(Math.pow(i / 24, g)); return d;
  }
  function pressGraph(pen) {
    var h = pcHandles(pen), X = function (x) { return (10 + x * 100).toFixed(1); }, Y = function (y) { return (110 - y * 100).toFixed(1); };
    return '<svg class="pcg" viewBox="0 0 120 120" width="150" height="150" role="img" aria-label="Pressure curve: drag the two handles" style="touch-action:none;flex:none">' +
      '<rect x="10" y="10" width="100" height="100" rx="3" fill="none" stroke="currentColor" stroke-opacity=".25"/>' +
      '<path d="M10 110L110 10" stroke="currentColor" stroke-opacity=".2" stroke-dasharray="3 3" fill="none"/>' +
      '<path data-pcline d="M10 110L' + X(h[0]) + ' ' + Y(h[1]) + 'M110 10L' + X(h[2]) + ' ' + Y(h[3]) + '" stroke="currentColor" stroke-opacity=".35" fill="none"/>' +
      '<path data-pccurve d="' + pcPath(pen) + '" stroke="var(--accent)" stroke-width="2.5" fill="none" stroke-linecap="round"/>' +
      [0, 1].map(function (i) { return '<g data-pcg="' + i + '" style="cursor:grab"><circle class="pch" cx="' + X(h[i * 2]) + '" cy="' + Y(h[i * 2 + 1]) + '" r="16" fill="transparent"/><circle class="pcd" cx="' + X(h[i * 2]) + '" cy="' + Y(h[i * 2 + 1]) + '" r="6" fill="var(--paper)" stroke="var(--accent)" stroke-width="2.5"/></g>'; }).join('') +
      '<text x="60" y="119" text-anchor="middle" font-size="7" fill="currentColor" fill-opacity=".6">how hard you press</text>' +
      '<text x="5" y="60" text-anchor="middle" font-size="7" fill="currentColor" fill-opacity=".6" transform="rotate(-90 5 60)">the line</text></svg>';
  }
  (function () { // dragging a handle: the pen follows at once; the card is built again when the finger lifts
    var drag = null;
    $('tools').addEventListener('pointerdown', function (e) {
      var g = e.target.closest && e.target.closest('[data-pcg]'); if (!g) return;
      var svg = g.ownerSVGElement, pn = INKOPT.pen;
      e.preventDefault(); e.stopPropagation();
      pn.pcv = pcHandles(pn).slice(); pn.pc = 'custom';
      drag = { i: +g.dataset.pcg, svg: svg, g: g, id: e.pointerId };
      try { g.setPointerCapture(e.pointerId); } catch (x) {}
    }, true);
    $('tools').addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var r = drag.svg.getBoundingClientRect(), pn = INKOPT.pen, i = drag.i;
      var x = Math.max(0, Math.min(1, ((e.clientX - r.left) / r.width * 120 - 10) / 100)), y = Math.max(0, Math.min(1, 1 - ((e.clientY - r.top) / r.height * 120 - 10) / 100));
      pn.pcv[i * 2] = Math.round(x * 100) / 100; pn.pcv[i * 2 + 1] = Math.round(y * 100) / 100;
      var h = pn.pcv, X = function (v) { return (10 + v * 100).toFixed(1); }, Y = function (v) { return (110 - v * 100).toFixed(1); };
      drag.g.querySelectorAll('circle').forEach(function (c) { c.setAttribute('cx', X(h[i * 2])); c.setAttribute('cy', Y(h[i * 2 + 1])); });
      drag.svg.querySelector('[data-pccurve]').setAttribute('d', pcPath(pn));
      drag.svg.querySelector('[data-pcline]').setAttribute('d', 'M10 110L' + X(h[0]) + ' ' + Y(h[1]) + 'M110 10L' + X(h[2]) + ' ' + Y(h[3]));
      applyInk();
    }, true);
    function end(e) { if (!drag || e.pointerId !== drag.id) return; drag = null; savePref(); setTool('pen'); }
    $('tools').addEventListener('pointerup', end, true); $('tools').addEventListener('pointercancel', end, true);
  })();
  function slider(label, key, field, min, max, val, scale) {
    return '<label class="oslider">' + label + '<input type="range" data-k="' + key + '" data-f="' + field + '" data-scale="' + (scale || 1) + '" min="' + min + '" max="' + max + '" value="' + Math.round(val * (scale || 1)) + '"></label>';
  }
  var HINT = function (t) { return '<span class="where" style="padding:0 8px;white-space:nowrap">' + t + '</span>'; };
  // Each kind of pen (Pen, Pencil, Marker…) and each home-made tip remembers its own size, colour and opacity.
  function penKey() { return INKOPT.pen.cs ? 'cs:' + INKOPT.pen.cs : INKOPT.pen.b; }
  function switchPen(change) {
    var P = INKOPT.pen, m = P.mem || (P.mem = {});
    m[penKey()] = { s: P.s, c: P.c, o: P.o };
    change();
    var r = m[penKey()];
    if (r) { P.s = r.s; P.c = r.c; P.o = r.o == null ? 1 : r.o; }
    else if (P.b === 'highlighter' && !P.cs && P.c === 'ink') P.c = '#f2c94c';
    applyInk(); savePref();
  }
  // ---------- Ready pens (3.83): a pen with its colour, size and settings, saved under a name ----------
  // PREF.pens = [{ id, n: name, v: what RPF lists }], on this device only, never in a note. The one in hand is INKOPT.pen.rp;
  // its saved settings change only by "Keep the new settings". What the pen was before a ready pen was taken waits in
  // INKOPT.pen.plain: tapping a brush (Pen, Pencil…) brings it back.
  var RPF = ['b', 'cs', 'c', 's', 'o', 'st', 'stab', 'avg', 'snap', 'th', 'po', 'dk', 'pc', 'pcv', 'spd', 'tap', 'mnz', 'tw', 'to'];
  var RPN = { b: 'Brush', cs: 'Tip', c: 'Colour', s: 'Size', o: 'Opacity', st: 'Smoothing', stab: 'Stabiliser', avg: 'Averaging', snap: 'Hold to make shapes', th: 'Pressure: thickness', po: 'Pressure: opacity', dk: 'Pressure: darkness', pc: 'Pressure curve', spd: 'Faster = thinner', tap: 'Taper', mnz: 'Minimum size', tw: 'Tilt: thickness', to: 'Tilt: opacity' };
  function rpAll() { return Array.isArray(PREF.pens) ? PREF.pens : (PREF.pens = []); }
  function rpGet(id) { return id ? rpAll().filter(function (r) { return r.id === id; })[0] : null; }
  function rpCur() { return rpGet(INKOPT.pen.rp); }
  function rpStyle(id) { return id ? MYSTYLES.filter(function (d) { return d.id === id; })[0] : null; }
  function rpSnap() { var P = INKOPT.pen, v = {}; RPF.forEach(function (k) { if (P[k] != null) v[k] = Array.isArray(P[k]) ? P[k].slice() : P[k]; }); return v; }
  function rpPut(v) { var P = INKOPT.pen; RPF.forEach(function (k) { if (v[k] == null) delete P[k]; else P[k] = Array.isArray(v[k]) ? v[k].slice() : v[k]; }); if (!window.QNInk.BRUSH[P.b]) P.b = 'pen'; if (P.cs && !rpStyle(P.cs)) delete P.cs; }
  function rpNorm(v) { // every setting with its default filled in, so two pens can be compared
    var B = window.QNInk.BRUSH[v.b] || window.QNInk.BRUSH.pen, q = function (x, d) { return Math.round((x == null ? d : x) * 100) / 100; };
    return { b: v.b, cs: rpStyle(v.cs) ? v.cs : '', c: String(v.c).toLowerCase(), s: q(v.s, 3), o: q(v.o, 1), st: q(v.st, B.stream), stab: q(v.stab, 0), avg: q(v.avg, 0), snap: v.snap !== false, th: q(v.th, Math.min(0.7, B.thin + 0.1)), po: q(v.po, 0), dk: q(v.dk, 0),
      pc: (v.pc || 'normal') + (v.pc === 'custom' ? String(v.pcv) : ''), spd: q(v.spd, 0), tap: q(v.tap, 0), mnz: q(v.mnz, 0), tw: q(v.tw, 0), to: q(v.to, 0) };
  }
  function rpDiff(r) { var a = rpNorm(r.v), b = rpNorm(INKOPT.pen); return Object.keys(a).filter(function (k) { return a[k] !== b[k]; }); }
  function rpUse(id) { var r = rpGet(id); if (!r) return; var P = INKOPT.pen; if (!rpCur()) P.plain = rpSnap(); P.rp = id; rpPut(r.v); applyInk(); savePref(); setTool('pen'); }
  function rpLeave() { var P = INKOPT.pen; if (!P.rp) return; delete P.rp; if (P.plain) { rpPut(P.plain); delete P.plain; } }
  function rpMark() { // the dot: the pen in hand isn't as it was saved
    var P = INKOPT.pen; if (!P.rp) return; var r = rpCur(), b = $('penOpts').querySelector('[data-rp="' + P.rp + '"]'); if (r && b) b.classList.toggle('chg', rpDiff(r).length > 0);
  }
  function rpSvg(v) { // a stroke of the pen: its brush, colour and (roughly) its size
    var st = rpStyle(v.cs), c = v.c === 'ink' || !hexOk(v.c) ? 'var(--ink)' : v.c, B = window.QNInk.BRUSH[v.b] || window.QNInk.BRUSH.pen, op = Math.max(0.35, v.o == null ? 1 : v.o);
    if (st) return defPreview(st).replace('color:var(--ink)', 'color:' + c + ';opacity:' + op);
    var w = Math.max(1.3, Math.min(v.b === 'highlighter' ? 12 : 8, 0.4 + 0.75 * Math.sqrt((v.s || 3) * B.size))), halo = '';
    var d = { marker: 'M4 17C9 5 13 20 20 8', highlighter: 'M3 12H21', brush: 'M2 18C7 2 10 21 22 5C15 18 8 27 2 18Z' }[v.b] || 'M3 18C8 4 12 22 21 6';
    if (hexOk(v.c)) { var n = parseInt(v.c.slice(1), 16), l = (0.3 * (n >> 16) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255)) / 255; if (l < 0.42 || l > 0.8) halo = 'var(--muted)'; } // a colour near the shelf's own gets a faint edge (in the grey and dark looks, and white)
    var P = function (col, ww, o) { return '<path d="' + d + '" style="fill:' + (v.b === 'brush' ? col : 'none') + ';stroke:' + (v.b === 'brush' && ww < 0.1 ? 'none' : col) + ';stroke-width:' + ww.toFixed(1) + ';stroke-linecap:' + (v.b === 'highlighter' || v.b === 'pencil' ? 'butt' : 'round') + ';opacity:' + o + (v.b === 'pencil' ? ';stroke-dasharray:1.2 1.1' : '') + '"/>'; };
    return '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">' + (halo ? P(halo, (v.b === 'brush' ? 0 : w) + 1.3, 0.55) : '') + P(c, v.b === 'brush' ? 0 : w, op) + '</svg>';
  }
  function rpChips() {
    var cur = rpCur();
    return rpAll().map(function (r) { var on = r === cur; return '<button type="button" class="ochip' + (on && rpDiff(r).length ? ' chg' : '') + '" data-rp="' + esc(r.id) + '" aria-label="' + esc(r.n) + '" aria-pressed="' + on + '">' + rpSvg(r.v) + '<span>' + esc(r.n) + '</span></button>'; }).join('') +
      '<button type="button" class="ochip" data-rpsave title="Keeps the pen as it is now (brush, colour, size and every setting) under a name">+ Save this pen</button>';
  }
  function rpName(n) { var k = n, i = 1; while (rpAll().some(function (r) { return r.n === k; })) k = n + ' ' + (++i); return k; }
  function rpAdd(n, v, after) { var r = { id: 'p' + Math.random().toString(36).slice(2, 9), n: rpName(n), v: v }, L = rpAll(), i = after ? L.indexOf(after) : -1; L.splice(i < 0 ? L.length : i + 1, 0, r); return r; }
  function rpSave() { // the pen in hand under a new name; its card opens for the name
    var st = rpStyle(INKOPT.pen.cs), c = rpCur(), r = rpAdd(c ? c.n : st && st.name || window.QNInk.BRUSH[INKOPT.pen.b].label, rpSnap());
    if (window.QNUsage) QNUsage.layout('ready-pen:save', {}); rpUse(r.id); rpCard(r.id, true);
  }
  function rpSay(k, v) { return k === 'b' ? window.QNInk.BRUSH[v].label : k === 'c' || k === 'cs' || k === 'pc' || k === 'snap' ? '' : k === 's' ? String(Math.round(v * 10) / 10) : Math.round(v * 100) + '%'; }
  function rpCard(id, fresh) { // hold a ready pen: its name, what it is, keep or drop what was changed, duplicate, remove
    var r = rpGet(id), b = $('penOpts').querySelector('[data-rp="' + id + '"]') || $('penOpts'); if (!r) return;
    var a = rpNorm(r.v), st = rpStyle(r.v.cs), df = r === rpCur() ? rpDiff(r) : [], now = rpNorm(INKOPT.pen);
    var say = df.slice(0, 3).map(function (k) { var x = rpSay(k, now[k]); return RPN[k] + (x ? ' ' + x + ' (saved: ' + rpSay(k, a[k]) + ')' : ''); }).join(', ') + (df.length > 3 ? ' and ' + (df.length - 3) + ' more' : '');
    var B = function (v, l, cls) { return '<button type="button" data-v="' + v + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + l + '</button>'; };
    popAt(b, '<div class="rpcard"><label><span>Name</span><input type="text" maxlength="24" autocomplete="off" enterkeyhint="done" value="' + esc(r.n) + '"></label><p>' + esc((st ? st.name || DEFKIND[st.k] : window.QNInk.BRUSH[a.b].label) + ', size ' + rpSay('s', a.s) + (a.o < 1 ? ', opacity ' + rpSay('o', a.o) : '')) + (df.length ? '<br><b>Changed now:</b> ' + esc(say) : '') + '</p>' +
      (df.length ? B('keep', 'Keep the new settings', 'go') + B('back', 'Back to how it was saved') : '') + (fresh ? B('ok', 'Done', 'go') : B('dup', 'Duplicate') + B('del', 'Remove', 'bad')) + '</div>', function (x) {
      var v = x.dataset.v; $('pop').classList.add('hidden');
      if (v === 'keep') { r.v = rpSnap(); savePref(); setTool('pen'); toast('\u201c' + r.n + '\u201d keeps the new settings.', null, null, 2500); }
      else if (v === 'back') rpUse(r.id);
      else if (v === 'dup') { var d = rpAdd(r.n, JSON.parse(JSON.stringify(r.v)), r); savePref(); setTool('pen'); rpCard(d.id); }
      else if (v === 'del') rpDel(r);
    });
    var pop = $('pop'), i = pop.querySelector('input'), br = b.getBoundingClientRect(), sr = (b.closest('.shelf') || b).getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight, top0;
    if (sr.left >= pw + 16 || innerWidth - sr.right >= pw + 16) pop.style.left = (sr.left >= pw + 16 ? sr.left - pw - 8 : sr.right + 8) + 'px'; // beside its shelf; with no room there, under the pen (or over it), so the pen stays in view
    else { pop.style.left = Math.max(8, Math.min(innerWidth - pw - 8, sr.left + sr.width / 2 > innerWidth / 2 ? sr.right - pw : sr.left)) + 'px'; pop.style.top = (br.bottom + 8 + ph <= innerHeight - 8 || br.top < ph + 16 ? Math.min(br.bottom + 8, innerHeight - ph - 8) : br.top - ph - 8) + 'px'; }
    top0 = parseFloat(pop.style.top);
    i.addEventListener('input', function () { var n = i.value.trim().slice(0, 24); if (!n) return; r.n = n; clearTimeout(prefT); prefT = setTimeout(savePref, 400); [].forEach.call($('penOpts').querySelectorAll('[data-rp="' + id + '"]'), function (q) { q.setAttribute('aria-label', n); var sp = q.querySelector('span'); if (sp) sp.textContent = n; }); if (SH.map) SH.sig = ''; });
    i.addEventListener('change', savePref);
    i.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); i.blur(); if (e.key === 'Escape' || fresh) pop.classList.add('hidden'); } });
    var fit = function () { if (!i.isConnected || pop.classList.contains('hidden')) { if (window.visualViewport) visualViewport.removeEventListener('resize', fit); return; } pop.style.top = Math.max(8, Math.min(top0, innerHeight - shKb() - pop.offsetHeight - 8)) + 'px'; }; // above the keyboard
    if (window.visualViewport) visualViewport.addEventListener('resize', fit);
    if (fresh) { i.focus({ preventScroll: true }); i.select(); }
  }
  function rpDel(r) {
    var L = rpAll(), at = L.indexOf(r), held = r === rpCur(), was = held ? { v: rpSnap(), plain: INKOPT.pen.plain } : null, p = shPref(), ord = p.order.pen ? JSON.stringify(p.order.pen) : ''; if (at < 0) return;
    L.splice(at, 1); if (ord) p.order.pen.forEach(function (s) { s.k = s.k.filter(function (k) { return k !== 'rp:' + r.id; }); });
    if (held) { rpLeave(); applyInk(); } savePref(); setTool('pen'); var now = p.order.pen ? JSON.stringify(p.order.pen) : '';
    toast('Removed \u201c' + r.n + '\u201d', 'Undo', function () {
      if (rpGet(r.id)) return; rpAll().splice(at, 0, r); if (ord && now === (shPref().order.pen ? JSON.stringify(shPref().order.pen) : '')) shPref().order.pen = JSON.parse(ord);
      if (held && !rpCur()) { var P = INKOPT.pen; P.plain = was.plain || rpSnap(); P.rp = r.id; rpPut(was.v); applyInk(); }
      savePref(); if (S.view === 'note') setTool(PREF.tool); }, 7000);
  }
  (function () { // hold a ready pen (or a right click): its card; lifting then does nothing
    var T = $('tools'), t = 0, at = null, fired = false;
    function pen(e) { return e.target.closest && !$('penOpts').classList.contains('edit') ? e.target.closest('[data-rp]') : null; }
    T.addEventListener('pointerdown', function (e) { fired = false; clearTimeout(t); var b = pen(e); if (!b || e.button) return; at = [e.clientX, e.clientY]; t = setTimeout(function () { fired = true; rpCard(b.dataset.rp); }, 450); }, true);
    T.addEventListener('pointermove', function (e) { if (at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 9) clearTimeout(t); }, true);
    ['pointerup', 'pointercancel'].forEach(function (k) { document.addEventListener(k, function () { clearTimeout(t); at = null; if (fired) setTimeout(function () { fired = false; }, 60); }, true); });
    T.addEventListener('click', function (e) { if (fired) { fired = false; e.stopPropagation(); e.preventDefault(); } }, true);
    T.addEventListener('contextmenu', function (e) { var b = pen(e); if (!b) return; e.preventDefault(); e.stopPropagation(); if (!fired && e.pointerType === 'mouse') rpCard(b.dataset.rp); }, true);
  })();
  var SIZE_MAX = function () { return PREF.bigSize || INKOPT.pen.s > 24 ? 120 : 24; };
  function cvTool(t) { return t === 'paper' ? 'type' : t; } // (3.54) the Paper tool works on the page like Text: tap paper to pick and move it, double tap to write on it
  function setTool(t) {
    S.cardAct = null; // (3.57) another tool's card replaces the Voice or Transcribe card
    if (t === 'highlighter') { rpLeave(); INKOPT.pen.b = 'highlighter'; t = 'pen'; }
    PREF.tool = t; savePref(); if (window.QNUsage) QNUsage.tool(t); // (3.62, #242)
    if (S.canvas) { applyInk(); S.canvas.setTool(cvTool(t)); }
    Array.prototype.forEach.call($('tools').querySelectorAll('[data-tool]'), function (b) { b.setAttribute('aria-pressed', b.dataset.tool === t ? 'true' : 'false'); });
    var o = INKOPT, html = '', G = function (x, half) { return '<div class="grp' + (half ? ' half' : '') + '">' + x + '</div>'; };
    var SNAPG = function () { // (3.68) snapping: one switch, and what it snaps to
      var sn = INKOPT.snap, on = !!sn.on, K = function (k, label, tip) { return chip(label, 'data-vsnap="' + k + '" title="' + tip + '"', on && sn[k] !== false); };
      return '<div class="olabel">Snapping</div>' + G(chip(on ? 'Snapping on' : 'Snapping off', 'data-vsnap="on" title="Points you place or drag, shapes you draw and things you move land on what is near"', on) +
        K('n', 'Nodes', 'Nodes and points of paths and curves, ends of lines, corners') + K('e', 'Edges', 'Anywhere on an outline or a box edge') + K('c', 'Centres', 'The middle of each thing (and lining up with it)') +
        K('g', 'Grid', 'The page\'s grid lines (Page settings › Grid)') + K('gd', 'Guides', 'The ruler, set squares and protractor')) +
        G(HINT('A pink square shows what a point snapped to; dashed lines show what it lines up with.'));
    };
    if (t === 'pen') {
      var fm = PREF.finger || 'auto';
      html = G(Object.keys(window.QNInk.BRUSH).map(function (k) { return chip(window.QNInk.BRUSH[k].label, 'data-brush="' + k + '"', o.pen.b === k && !rpCur()); }).join('')) + G(mirChip()) + // (3.85)
        G(rpChips()) +
        G(swatches(o.pen.c, 'pen')) + '<div class="osec">My tips &amp; lines</div>' + G(styleChips('pen', o.pen.cs, 'data-cs')) +
        tipSpacing(o.pen.cs) +
        G(slider('Size', 'pen', 's', 1, SIZE_MAX(), o.pen.s) + chip('Bigger sizes', 'data-big title="Sizes up to 120 (or double-tap the size slider on the page)"', SIZE_MAX() > 24) + slider('Opacity', 'pen', 'o', 5, 100, o.pen.o, 100) +
          slider('Smoothing', 'pen', 'st', 0, 95, o.pen.st != null ? o.pen.st : window.QNInk.BRUSH[o.pen.b].stream, 100) +
          slider('Stabiliser', 'pen', 'stab', 0, 100, o.pen.stab || 0, 100) + slider('Averaging', 'pen', 'avg', 0, 100, o.pen.avg || 0, 100)) +
        G(HINT('Smoothing rounds the line off · Stabiliser holds it back like a rope · Averaging follows the average of your last stretch')) +
        G(chip('Hold to make shapes', 'data-snap title="Draw a rough circle, box, triangle, star, line… and keep the pen still at the end: it becomes a clean shape. Keep holding and move to size or turn it."', o.pen.snap !== false)) +
        G(HINT('Finger') + chip('Auto', 'data-finger="auto" title="Draws until a pen is used, then moves the page"', fm === 'auto') +
          chip('Draws', 'data-finger="draw"', fm === 'draw') + chip('Moves the page', 'data-finger="scroll"', fm === 'scroll')) +
        // How the pen's pressure and tilt shape the line (from the next stroke on; like Affinity's pressure and tilt).
        '<div class="osec">Pressure</div>' +
        G(slider('Thickness', 'pen', 'th', 0, 95, o.pen.th != null ? o.pen.th : Math.min(0.7, window.QNInk.BRUSH[o.pen.b].thin + 0.1), 100) +
          slider('Opacity', 'pen', 'po', 0, 100, o.pen.po || 0, 100) + slider('Darkness', 'pen', 'dk', 0, 100, o.pen.dk || 0, 100)) +
        G(HINT('Opacity: lighter presses let more of the page show through · Darkness: the colour itself gets darker the harder you press (lighter for a light touch), still fully covering')) + // (3.49, #176)
        G(HINT('Curve') + chip('Soft', 'data-pc="soft" title="Light pressure already gives a full line"', o.pen.pc === 'soft') +
          chip('Normal', 'data-pc="normal"', !o.pen.pc || o.pen.pc === 'normal') + chip('Firm', 'data-pc="firm" title="You have to press harder for a full line"', o.pen.pc === 'firm') +
          chip('Custom', 'data-pc="custom" title="Drag the two handles of the curve below"', o.pen.pc === 'custom')) +
        G(pressGraph(o.pen)) +
        // (3.47, #176) Speed, taper and minimum size: how fast the pen goes and where the line starts and ends also shape its width. Device-side, nothing is saved in a note; all at 0 = as before.
        '<div class="osec">Speed, taper and minimum size <small>(pen strokes)</small></div>' +
        G(slider('Faster = thinner', 'pen', 'spd', 0, 100, o.pen.spd || 0, 100) + slider('Taper', 'pen', 'tap', 0, 100, o.pen.tap || 0, 100) + slider('Minimum size', 'pen', 'mnz', 0, 90, o.pen.mnz || 0, 100)) +
        G(HINT('Taper thins both ends of a line when the pen lifts · Minimum size is the thinnest that pressure or speed will make the line · How see-through or dark the line gets with pressure: Pressure › Opacity and Darkness above')) +
        '<div class="osec">Tilt <small>(if your pen reports it)</small></div>' +
        G(slider('Thickness', 'pen', 'tw', 0, 100, o.pen.tw || 0, 100) + slider('Opacity', 'pen', 'to', 0, 100, o.pen.to || 0, 100)) +
        G('<button type="button" class="ochip" data-act="pencheck">Check my pen</button>');
    } else if (t === 'curve') {
      // (3.42) Mathematical curves: their points shape them, so a nudge moves a point (a line: its end) and never squiggles them.
      var cs = (S.curveSt && S.curveSt.editing) ? S.curveSt : null, ck = o.curve.k || 'bspline', chw = o.curve.how || 'points';
      var CA = function (a, label, tip, dis) { return '<button type="button" class="ochip" data-cact="' + a + '" title="' + tip + '"' + (dis ? ' aria-disabled="true" style="opacity:.45"' : '') + '>' + label + '</button>'; };
      html = '<div class="olabel">' + (cs ? 'Kind of this curve' : 'Kind') + '</div>' +
        G(window.QNCurves.KINDS.map(function (k) { return chip(k[1], 'data-set="curve.k" data-v="' + k[0] + '" title="' + esc(k[2]) + (cs ? ' (turns this curve into one, same shape)' : '') + '"', ck === k[0]); }).join('')) +
        G(HINT('New curves') + chip('Place points', 'data-set="curve.how" data-v="points" title="Tap to put each point; drag while placing to move it (Bézier: the drag pulls out its handles). Tap the last point again to finish, or the first to close a loop."', chw === 'points') +
          chip('Trace over', 'data-set="curve.how" data-v="trace" title="Draw over your sketch: a curve is fitted to it"', chw === 'trace')) +
        (cs ? '<div class="olabel">This curve' + (cs.building ? ' (placing points)' : '') + '</div>' +
          G(CA('done', cs.building ? 'Finish' : 'Done', 'Stop editing this curve') +
            CA('del', 'Delete point', 'Takes the picked point away', cs.pi < 0) +
            CA('break', 'Break', 'Splits the curve in two at the picked point (a loop opens there)', cs.pi < 0) +
            CA('join', 'Join' + (cs.ends ? ' (' + cs.ends + '/2)' : ''), 'Tap an end point of one curve, then an end point of another (or this one\'s other end), then Join', !cs.canJoin) +
            CA('close', 'Close loop', 'Joins this curve\'s two ends', cs.closed) +
            CA('topen', 'To pen line', 'Free again: Nudge and Smooth bend it')) +
          (cs.w != null ? G('<label class="oslider">Pull of this point<input type="range" data-cw min="-100" max="100" value="' + Math.round(Math.log(cs.w) / Math.LN10 * 50) + '"></label>' + HINT('×' + (Math.round(cs.w * 100) / 100))) : '') : '') +
        G(HINT(cs ? 'Drag a point to move it; tap the curve to add one. Tap an end, then another curve\'s end, then Join. Tap empty space to let go.' :
          chw === 'trace' ? 'Draw over a sketch: it becomes a curve you can edit. Tap a curve to edit it.' : 'Tap to place points; tap the last one again to finish. Tap a curve to edit it.')) +
        G(HINT('Look: the Pen\'s brush, colour and size. Nudge moves a curve\'s nearest point; Erase › Slice leaves curves.'));
    } else if (t === 'vector') {
      // (3.64) Vector paths: nodes that are sharp, smooth or symmetric; straight or curved segments; Join and Break only when tapped.
      // (3.67) The Curve tool is folded in: Curve makes every kind (Bézier as the 3.64 Pen did), Nodes edits every kind.
      var vs = (S.vecSt && S.vecSt.editing) ? S.vecSt : null, vm = { node: 1, rect: 1, ell: 1, poly: 1, star: 1 }[o.vector.m] ? o.vector.m : 'curve';
      var cs2 = !vs && S.curveSt && S.curveSt.editing && S.curveSt.picks != null ? S.curveSt : null; // a curve of another kind being edited
      var VI = S.canvas && S.canvas.ink(), VP = function (part, title) { var x = VI && VI.vecPanel ? VI.vecPanel(part, 'card') : ''; return x ? '<div class="olabel">' + title + '</div>' + x : ''; }; // (3.66)
      var shapeName = { rect: 'Rectangle', ell: 'Ellipse', poly: 'Polygon', star: 'Star' }, kNow = vecKindNow(), kName = (VKINDS.filter(function (x) { return x[0] === kNow; })[0] || [0, 0, 'curve'])[2];
      var VA = function (a, label, tip, dis, v, on) { return '<button type="button" class="ochip" data-vact="' + a + '"' + (v ? ' data-v="' + v + '"' : '') + ' title="' + tip + '"' + (on != null ? ' aria-pressed="' + !!on + '"' : '') + (dis ? ' aria-disabled="true" style="opacity:.45"' : '') + '>' + label + '</button>'; };
      var none = !vs || !vs.picks, editing = vs || cs2, how = o.vector.how === 'trace' ? 'trace' : 'points';
      html = G(chip('Curve', 'data-set="vector.m" data-v="curve" title="Make curves of every kind: place points (Bézier: tap for a sharp node, drag for a smooth one) or trace over a sketch"', vm === 'curve') +
          chip('Nodes', 'data-set="vector.m" data-v="node" title="Tap a curve or path; tap or box its nodes or points to pick them, drag them, change them"', vm === 'node') +
          chip('Rectangle', 'data-set="vector.m" data-v="rect" title="Drag to draw one; its corners stay editable"', vm === 'rect') + chip('Ellipse', 'data-set="vector.m" data-v="ell" title="Drag to draw one; a pie, chord or arc too"', vm === 'ell') +
          chip('Polygon', 'data-set="vector.m" data-v="poly" title="Drag to draw one; its sides and corners stay editable"', vm === 'poly') + chip('Star', 'data-set="vector.m" data-v="star" title="Drag to draw one; its points and inner size stay editable"', vm === 'star')) +
        G((vm === 'curve' || vm === 'node' ? '' : chip('Round', 'data-vt="rd" title="As wide as it is high: a circle, a square. With the pen: one finger of the other hand on the page while you draw; on a keyboard Shift"', !!o.vector.rd) + chip('From the middle', 'data-vt="mid" title="The shape grows from where you start. With the pen: two fingers of the other hand (round as well); on a keyboard Alt"', !!o.vector.mid)) + mirChip()) + // (3.85)
        (vm === 'curve' || (vm === 'node' && editing) ? '<div class="olabel">' + (editing ? 'Kind of this curve' : 'Kind') + '</div>' +
          G(window.QNCurves.KINDS.map(function (k) { return chip(k[1], 'data-set="vector.k" data-v="' + k[0] + '" title="' + esc(k[2]) + (editing ? ' (turns this one into one, same shape)' : '') + '"', kNow === k[0]); }).join('')) : '') +
        (vm === 'curve' ? G(HINT('New curves') + chip('Place points', 'data-set="vector.how" data-v="points" title="Tap to put each point; tap the last one again to finish, or the first to close. Bézier: tap for a sharp node, drag for a smooth one."', how === 'points') +
          chip('Trace over', 'data-set="vector.how" data-v="trace" title="Draw over your sketch: a curve of this kind is fitted to it"', how === 'trace')) : '') +
        (vs && (vm === 'node' || vm === 'curve') ? '<div class="olabel">This path' + (vs.build ? ' (placing nodes)' : '') + ': ' + vs.n + (vs.n === 1 ? ' node' : ' nodes') + (vs.closed ? ', closed' : '') + (vs.picks ? ' · ' + vs.picks + ' picked' : '') + '</div>' +
          G(VA('done', vs.build ? 'Finish' : 'Done', 'Stop editing this path') + VA('all', 'All nodes', 'Pick every node')) +
          '<div class="olabel">Nodes picked</div>' +
          G(VA('type', 'Sharp', 'A corner: its handles move on their own', none, 'c', vs.type === 'c') + VA('type', 'Smooth', 'Its handles stay in line', none, 's', vs.type === 's') +
            VA('type', 'Symmetric', 'Its handles stay in line and as long', none, 'y', vs.type === 'y')) +
          G(VA('straight', 'Straight', 'The segments at the picked nodes (none picked: all) become straight lines') + VA('curved', 'Curved', 'The straight segments at the picked nodes (none picked: all) bend into a smooth curve') +
            VA('del', 'Delete', 'Takes the picked nodes away', none)) +
          G(VA('break', 'Break', 'Opens the path at the picked node (an open one becomes two)', !vs.canBreak) +
            VA('join', 'Join', 'Tap an end node, then an end node of another path or curve (or the other end of this one), then Join', !vs.canJoin) +
            VA('close', 'Close', 'Joins this path\'s two ends', vs.closed || vs.n < 2)) +
          (vs.more ? G(HINT('This path has ' + vs.more + ' more outline' + (vs.more > 1 ? 's' : '') + ' (holes or pieces); Nodes edits the main one') + VA('separate', 'Separate', 'Each outline becomes a path of its own, so you can edit its nodes')) : '') : '') +
        ((vs && vs.picks > 1) || (cs2 && cs2.picks > 1) ? '<div class="olabel">Line up the picked ' + (vs ? 'nodes' : 'points') + '</div>' + G(['l', 'cx', 'r', 't', 'cy', 'b'].map(function (a) { return VA('nalign', { l: 'Left', cx: 'Centre', r: 'Right', t: 'Top', cy: 'Middle', b: 'Bottom' }[a], 'Line them up: ' + { l: 'left', cx: 'centres', r: 'right', t: 'top', cy: 'middles', b: 'bottom' }[a], false, a); }).join('') +
          ((vs ? vs.picks : cs2.picks) > 2 ? VA('nalign', 'Spread across', 'Even spaces from left to right', false, 'dx') + VA('nalign', 'Spread down', 'Even spaces from top to bottom', false, 'dy') : '')) : '') +
        (cs2 && (vm === 'node' || vm === 'curve') ? '<div class="olabel">This ' + esc(kName) + (cs2.building ? ' (placing points)' : '') + ': ' + cs2.n + ' points' + (cs2.closed ? ', closed' : '') + (cs2.picks ? ' · ' + cs2.picks + ' picked' : '') + '</div>' +
          G(VA('done', cs2.building ? 'Finish' : 'Done', 'Stop editing this curve') + VA('all', 'All points', 'Pick every point') + VA('del', 'Delete', 'Takes the picked points away', !cs2.picks)) +
          G(VA('break', 'Break', 'Splits the curve at the picked point (a loop opens there)', !cs2.canBreak) +
            VA('join', 'Join', 'Tap an end point, then an end of another curve or path (or the other end of this one), then Join', !cs2.canJoinN) +
            VA('close', 'Close', 'Joins this curve\'s two ends', cs2.closed) + VA('topen', 'To pen line', 'Free again: Nudge and Smooth bend it')) +
          (cs2.w != null ? G('<label class="oslider">Pull of this point<input type="range" data-cw min="-100" max="100" value="' + Math.round(Math.log(cs2.w) / Math.LN10 * 50) + '"></label>' + HINT('×' + (Math.round(cs2.w * 100) / 100))) : '') : '') +
        (editing ? G(HINT('<b>' + (vs && vs.shape ? 'This ' + shapeName[vs.shape].toLowerCase() : vs ? 'This path' : 'This ' + esc(kName)) + '</b>')) : G(HINT('<b>New ' + (shapeName[vm] ? shapeName[vm].toLowerCase() + 's' : 'curves and paths') + '</b> · colour, width and opacity are the Pen\'s'))) +
        VP('shape', editing ? 'Its settings' : 'Settings') + VP('style', 'Stroke and fill') + (editing ? VP('xf', 'Size and place') : '') + SNAPG() +
        G(HINT(shapeName[vm] ? 'Drag to draw ' + (/^[aeiou]/i.test(shapeName[vm]) ? 'an ' : 'a ') + shapeName[vm].toLowerCase() + ' (a tap: a standard size). Tap one to change it here; tap empty space to let go. Moving its nodes with Nodes makes it an ordinary path.' :
          vm === 'curve' ? (how === 'trace' ? 'Draw over a sketch: it becomes a ' + esc(kName) + ' you can edit with Nodes.' : kNow === 'bezier' ? 'Tap for a sharp node, drag for a smooth one (the drag pulls out its handles). Tap the first node to close the path, the last one (or Finish) to stop. Tap an open end of a path or curve to go on drawing from it.' :
            'Tap to place points; tap the last one again to finish, the first one to close. Drag a point to move it.') :
          'Tap a curve or path to see its nodes (Bézier) or points (other kinds). Tap one to pick it, hold to add or take one out, drag on empty space to box several; drag them to move. Tap the curve to add one; on a path, drag it to bend it. Tap empty space to let go.')) +
        '<div class="olabel">SVG</div>' + G('<button type="button" class="ochip" data-svgin title="Open an SVG file: its shapes become vector paths you can edit (holding the Add button pastes SVG code too)">Bring in an SVG</button>' +
          '<button type="button" class="ochip" data-svgout title="Every shown layer\'s drawing as an SVG file (Select › Save as an SVG file: only the picked things)">Save the drawing as SVG</button>') + // (3.69)
        G(HINT('Nothing joins by itself: pick two ends and tap Join. Each curve stays its kind; Kind changes it. Select › Stroke and fill, and Size and place, work on picked things too.'));
    } else if (t === 'erase') {
      html = G(chip('Whole stroke', 'data-k="erase" data-m="stroke"', o.erase.m === 'stroke') + chip('Slice', 'data-k="erase" data-m="slice"', o.erase.m === 'slice') +
        slider('Size', 'erase', 's', 3, 60, o.erase.s));
    } else if (t === 'lasso') {
      var lm = (o.lasso && o.lasso.m) || 'most', how = o.lasso.how || 'loop', sc = o.lasso.sc || 'all';
      html = G(chip('Lasso', 'data-set="lasso.how" data-v="loop" title="Draw a loop round things"', how === 'loop') +
          chip('Tap to pick', 'data-set="lasso.how" data-v="tap" title="A quick tap picks just that (empty space: nothing); tap and hold adds it, or takes it out if already picked"', how === 'tap') +
          chip('Tap and lasso', 'data-set="lasso.how" data-v="both" title="One tap picks a thing; hold on another to add it (hold again to take it out); drag to draw a loop"', how === 'both') +
          chip('Words', 'data-set="lasso.wd" data-v="' + (o.lasso.wd === 'on' ? 'off' : 'on') + '" title="Every loop or tap takes words, across several cards too. Off: a loop that stays inside one text still takes its words"', o.lasso.wd === 'on')) + // (3.50.0, #149) (3.91, #297: Words)
        G(HINT('From') + chip('All layers', 'data-set="lasso.sc" data-v="all"', sc === 'all') + chip('This layer', 'data-set="lasso.sc" data-v="layer"', sc === 'layer') +
          chip('This group', 'data-set="lasso.sc" data-v="group" title="The layer group the current layer is in"', sc === 'group')) +
        G(HINT('Picks what is') + chip('Partly in', 'data-k="lasso" data-m="part" title="Anything the loop touches"', lm === 'part') +
          chip('Mostly in', 'data-k="lasso" data-m="most" title="At least half inside the loop"', lm === 'most') +
          chip('Fully in', 'data-k="lasso" data-m="full" title="Only what is completely inside"', lm === 'full')) +
        (how === 'tap' ? '' : G(HINT('A new loop') + chip('Picks new', 'data-set="lasso.op" data-v="new" title="A new selection"', (o.lasso.op || 'new') === 'new') + chip('+ Adds', 'data-set="lasso.op" data-v="add" title="Add to what is picked"', o.lasso.op === 'add') +
          chip('− Takes out', 'data-set="lasso.op" data-v="sub" title="Take away from what is picked"', o.lasso.op === 'sub'))) +
        G(HINT(how === 'tap' ? 'Tap picks one. Tap and hold adds it, or takes it out. Tap empty space to clear. Drag to move, corner to resize, knob to rotate.' : 'Circle to select, or tap one. Tap empty space to clear. Drag to move, corner to resize, knob to rotate.')) +
        G(HINT('Catch') + [['light', 'Light', 'Moving and turning: a thing is held for a moment at an edge, a middle or a straight angle; pull on and it lets go'], ['strong', 'Stronger', 'The same, from twice as far'], ['off', 'Off', 'Nothing holds it (Snapping has its own switch)']].map(function (v) { return chip(v[1], 'data-set="lasso.mc" data-v="' + v[0] + '" title="' + v[2] + '"', (o.lasso.mc || 'light') === v[0]); }).join('')) + // (3.94)
        G(HINT('Degrees') + chip('By the finger', 'data-set="lasso.mn" data-v="finger" title="While turning, the angle shows beside your finger or pen"', o.lasso.mn !== 'mid') + chip('In the middle', 'data-set="lasso.mn" data-v="mid" title="While turning, the angle shows in the middle of the thing"', o.lasso.mn === 'mid')) +
        G(HINT('Distances') + [['edges', 'To the edges', 'While moving: how far it is from each edge of the artboard it is on (without one: to the nearest things)'], ['near', 'To the nearest', 'While moving: only how far it is from the nearest thing beside it, and above or below it'], ['off', 'Off', 'No distances while moving']].map(function (v) { return chip(v[1], 'data-set="lasso.md" data-v="' + v[0] + '" title="' + v[2] + '"', (o.lasso.md || 'edges') === v[0]); }).join('')) + SNAPG();
    } else if (t === 'nudge') {
      var nw = o.nudge.w || 'thick', WCH = function (v, l, tt) { return chip(l, 'data-set="nudge.w" data-v="' + v + '" title="' + tt + '"', nw === v); }; // (3.76, #279) Width
      html = G(chip('Nudge', 'data-k="nudge" data-m="nudge"', o.nudge.m === 'nudge') + chip('Smooth', 'data-k="nudge" data-m="smooth"', o.nudge.m === 'smooth') + chip('Width', 'data-k="nudge" data-m="width" title="Rub along a line to make it thicker or thinner there, or give the line a shape"', o.nudge.m === 'width')) +
        (o.nudge.m === 'width' ? G(WCH('thick', 'Thicker', 'Rub along a line: thicker where the circle goes') + WCH('thin', 'Thinner', 'Rub along a line: thinner where the circle goes')) +
          G(WCH('taper', 'Taper', 'Tap or cross a line: thin at both ends') + WCH('start', 'Thin start', 'Tap or cross a line: thin where it begins') + WCH('end', 'Thin end', 'Tap or cross a line: thin where it ends') +
            WCH('swell', 'Swell', 'Tap or cross a line: widest in the middle') + WCH('pinch', 'Pinch', 'Tap or cross a line: narrow in the middle') + WCH('even', 'Even', 'Tap or cross a line: one width all along')) : '') +
        G(slider('Reach', 'nudge', 'r', 10, 160, o.nudge.r) + slider('Strength', 'nudge', 'k', 5, 100, o.nudge.k, 100)) +
        G(HINT('Works on') + chip('All under the circle', 'data-set="nudge.sc" data-v="all"', (o.nudge.sc || 'all') === 'all') + // (3.50.0, #139/#140)
          chip('First thing touched', 'data-set="nudge.sc" data-v="first" title="Only the line the circle touched first in each stroke"', o.nudge.sc === 'first') +
          chip('Only the selection', 'data-set="nudge.sc" data-v="sel" title="Pick lines with Select first, then choose Nudge / Smooth: only those change"', o.nudge.sc === 'sel')) +
        (o.nudge.m === 'width' ? G(HINT('Width: Thicker and Thinner change a line where you rub; the shapes change the whole line the circle touches. Works on pen lines and vector paths.')) : o.nudge.m === 'smooth' ? '' : G(HINT('Nudge: what is under the circle when you touch down follows your pen, and the pull fades along the line. Reach: how far along. Strength: how broad the pull is.')));
    } else if (t === 'fill') {
      html = G(chip('Draw a shape', 'data-k="fill" data-m="lasso"', o.fill.m === 'lasso') + chip('Tap an area', 'data-k="fill" data-m="tap"', o.fill.m === 'tap')) +
        G(swatches(o.fill.c, 'fill')) + '<div class="osec">Pattern</div>' + G(styleChips('fill', o.fill.pt, 'data-pt')) +
        (o.fill.pt ? G(slider('Pattern size', 'fill', 'ps', 20, 400, o.fill.ps || 1, 100) + slider('Spacing', 'fill', 'pd', 100, 400, o.fill.pd || 1, 100)) +
          G(HINT('Hold the pen still at the end of a shape for a clean circle, box, star…')) : G(HINT('Hold the pen still at the end of a shape for a clean circle, box, star…'))) +
        G(slider('Opacity', 'fill', 'o', 5, 100, o.fill.o, 100)) +
        G(slider('Smoothing', 'fill', 'sm', 0, 100, o.fill.sm || 0, 100)) + G(HINT('Smoothing rounds off a drawn shape\'s outline (Draw a shape)')); // (3.50.0, #164)
    } else if (t === 'text') {
      // Artistic text: part of the drawing, in the current layer. (Double-tap still makes a normal text box.)
      var TF = [['"Google Sans", Roboto, system-ui, sans-serif', 'Sans'], ['Lora, serif', 'Serif'], ['"JetBrains Mono", monospace', 'Mono'],
        ['Caveat, cursive', 'Handwriting'], ['"Permanent Marker", cursive', 'Marker'], ['"Playfair Display", serif', 'Display']];
      userFonts.forEach(function (f) { TF.push([fontCss(f), f.family]); });
      html = G(TF.map(function (f) { return chip('<span style="font-family:' + esc(f[0]) + '">' + f[1] + '</span>', 'data-tfont="' + esc(f[0]) + '"', o.text.font === f[0]); }).join('')) +
        G(swatches(o.text.c, 'text')) + G(slider('Size', 'text', 'fs', 10, 200, o.text.fs) + slider('Opacity', 'text', 'o', 5, 100, o.text.o, 100)) +
        G(HINT('Tap the page to write; tap text to change it. It is part of the drawing: Lasso it to move, turn or recolour it.'));
    } else if (t === 'paper') html = paperCard() + // (3.54) Paper is its own tool (Board, All); also on the Connect card (3.57, #221: no longer on the Text card)
        G(HINT('Add one, then drag it where you want it; stretch it from its corner. Double tap empty space to add one there (the kind you added last). One tap picks a paper; double tap to write on it. Drag its name to move it. One finger moves the page.'));
    else if (t === 'type') html = textCard() + // (3.57, #221) text tools only; Paper is in the Paper tool and on the Connect card
        G(HINT('One tap picks a text box (drag it to move it); double tap to type in it; double tap empty space for new text. One finger moves the page.'));
    else if (t === 'link') {
      var le = PREF.linkE == null ? '>' : PREF.linkE, lk = PREF.linkK || 'curve';
      html = G(HINT('Drag from one note or paper to another to join them. Drag out to empty space: a new one there, already joined. Tap a line to change or delete it.')) +
        '<div class="olabel">New lines</div>' + G(chip('→', 'data-lnke=">" title="Arrow at the end"', le === '>') + chip('↔', 'data-lnke="<>" title="Arrows at both ends"', le === '<>') + chip('—', 'data-lnke="" title="No arrows"', le === '')) +
        G(chip('Curved', 'data-lnkk="curve"', lk === 'curve') + chip('Straight', 'data-lnkk="line"', lk === 'line')) +
        paperCard(); // (3.50.0, #145) Paper (sticky notes, cards, sheets, cardboard) to connect, here too; it stays on the Text card as well
    }
    else if (t === 'hand') html = G(HINT('One finger moves the page; a tap does nothing. Double tap a thing to pick it (Select). Triple tap to type: in the text you tap, or new text on empty space.')) +
        G(HINT('Two fingers move, zoom and turn the page with every tool. Writing with the pen switches to Pen by itself.'));
    else if (t === 'guide') {
      var CI = S.canvas && S.canvas.ink();
      html = G(HINT('Tap to put one on the page; tap again to take it away.')) +
        G((CI ? CI.guideKinds() : []).map(function (k) { return chip(k[1], 'data-guide="' + k[0] + '"', CI.guideHas(k[0])); }).join('')) +
        G(mirChip(true)) + G(HINT('Mirror: draw on one side of the line and the other side draws itself (Pen, Vector and Fill). Drag the line by its lower handle, turn it by the round one. Both sides are ordinary drawings afterwards.')) + // (3.85)
        '<div class="olabel">Guide lines</div>' + G(chip('Rulers', 'data-grul title="Rulers along the top and left edge: drag a line out of one, drag it back to take it away"', !!o.guide.rul) + chip('+ Upright line', 'data-gl="x" title="A new upright guide line in the middle of the screen"') + chip('+ Level line', 'data-gl="y" title="A new level guide line in the middle of the screen"')) + // (3.87)
        G(HINT('Guide lines stay with the note. Tap one with this tool to pick it: drag it, type its exact place, lock it or take it away. Shapes, artboards and things you move snap to them.')) +
        '<div class="olabel">Perspective and grids</div>' +
        G((CI && CI.guideDirKinds ? CI.guideDirKinds() : []).map(function (k) { return chip(k[1], 'data-guide="' + k[0] + '"', CI.guideHas(k[0])); }).join('')) +
        G(chip('Lines follow the guides', 'data-gsnap title="A Pen line started at an edge follows it; with perspective or a grid on, a line takes the nearest direction"', o.guide.snap !== false)) +
        G(HINT('Drag a guide to move it, the knob to turn it (it catches every 15°), the square to size it. Then draw with the Pen along an edge.')) +
        G(HINT('Perspective: drag the round points (vanishing points); the horizon stays level. A Pen line heads for the nearest point (or goes level or upright); a curve that starts off every direction stays free. Isometric and square grids work the same way. These guides are not saved with the note (guide lines are).')) +
        G(chip('Clear all', 'data-gclear'));
    }
    else if (t === 'select') html = G(HINT('Drag text boxes by their dots to move them; drag the bar on the right to change the width.'));
    else if (t === 'artboard') { // (3.52, #145)
      var abs = S.canvas ? S.canvas.ink().artboards() : [];
      html = G(HINT('Drag to draw an artboard; drag inside one for an artboard in it. Drawing it over things takes them in; so does drawing, typing or dropping things on it, or dragging them in (drag them out to take them out). Moving it over things already there doesn\'t take them in. Paper (sticky, card, sheet, cardboard) is an artboard too.')) +
        '<div class="olabel">Belongs to an artboard when</div>' +
        G(chip('Its middle is inside', 'data-abm="mid" title="Mostly inside goes with the artboard; mostly outside stays"', (o.artboard.m || 'mid') === 'mid') +
          chip('All of it is inside', 'data-abm="full" title="Anything sticking out over the edge stays where it is"', o.artboard.m === 'full')) + abParts() + // (3.87)
        G(HINT('Move it: drag its outline, or hold its name and drag (with any tool). Tap its outline or name to pick it with everything on it: drag a corner or side to resize (over things takes them in); its bar has Name, Clip contents (only what is inside its edge shows), Export (a picture cut to its edge), Delete and Delete with contents. Connect joins artboards too.')) +
        (abs.length ? '<div class="olabel">On this page</div>' + G(abs.map(function (a) { return chip(esc(a.n || 'Artboard'), 'data-abgo="' + esc(a.id) + '" title="Go there"', false); }).join('')) : '');
    }
    var NAMES = { hand: 'Hand', type: 'Text', text: 'Text art', pen: 'Pen', curve: 'Curve', vector: 'Vector', erase: 'Erase', lasso: 'Select', nudge: 'Nudge / Smooth', fill: 'Fill', guide: 'Guides', select: 'Move', artboard: 'Artboard', paper: 'Paper', link: 'Connect' }; // (3.54) Paper's card, and Connect's (its title read "undefined")
    if (html) html = '<div class="ohead"><b>' + NAMES[t] + '</b><button type="button" data-act="side" title="Move the tools to the other side" aria-label="Move the tools to the other side">⇄</button>' +
      '<button type="button" data-act="closeopts" aria-label="Close">×</button></div>' + html;
    var sg = shOn() ? shSig(t, html) : ''; if (sg && SH.map && SH.sig === sg && $('penOpts').classList.contains('shv') && $('tools').classList.contains('opts')) { updatePenQuick(); return; } // (3.79) nothing on the shelves changed: they are left as they are
    shScroll(); $('penOpts').innerHTML = html; palettize(t); SH.sig = sg;
    var pd = $('tools').querySelector('.pdot'); if (pd) pd.style.background = INKOPT.pen.c === 'ink' ? 'var(--ink)' : INKOPT.pen.c;
    if (!shOn()) placeOpts(); // (the shelves were placed as they were made)
    updatePenQuick();
  }
  // The pen size control on the page: shown while the pen tool is on, or in Type mode once a pen has been used
  // (the pen writes there too).
  // The feedback button has a fixed place in the top bar of the list and of a note.
  function dockFeedback() { if (window.QNBug && QNBug.dock) QNBug.dock($(S.view === 'note' ? 'fbSlotNote' : 'fbSlotList')); }
  // ---- The quick corner (bottom left): the one or two things each tool changes most; the rest is in its card ----
  var TFONTS = ['"Google Sans", Roboto, system-ui, sans-serif', 'Lora, serif', '"JetBrains Mono", monospace', 'Caveat, cursive', '"Permanent Marker", cursive', '"Playfair Display", serif'];
  var QUICK = { // tool: [option group, field, [value, label]…]
    erase: ['erase', 'm', [['stroke', 'Whole'], ['slice', 'Slice']]],
    lasso: ['lasso', 'how', [['loop', 'Lasso'], ['tap', 'Tap']]],
    nudge: ['nudge', 'm', [['nudge', 'Nudge'], ['smooth', 'Smooth'], ['width', 'Width', 'Width: rub a line thicker or thinner, or give it a shape']]], // (3.76, #279) Width
    curve: ['curve', 'k', [['line', 'Line', 'Line'], ['catmull', 'C-R', 'Catmull-Rom'], ['bezier', 'Bézier', 'Bézier'], ['bspline', 'B-sp', 'B-spline'], ['nurbs', 'NURBS', 'NURBS'], ['tspline', 'T-sp', 'T-spline']]],
    fill: ['fill', 'm', [['lasso', 'Shape'], ['tap', 'Tap area']]],
    vector: ['vector', 'm', [['curve', 'Curve', 'Curve: Bézier, B-spline, NURBS and the other kinds; place points or trace'], ['node', 'Nodes', 'Nodes: pick, move and change them (every kind)'], ['rect', 'Rect', 'Rectangle'], ['ell', 'Ellipse', 'Ellipse'], ['poly', 'Poly', 'Polygon'], ['star', 'Star', 'Star']]] // (3.64; 3.66 shapes)
  };
  var VKINDS = [['line', 'Line', 'Line'], ['catmull', 'C-R', 'Catmull-Rom'], ['bezier', 'Bézier', 'Bézier'], ['bspline', 'B-sp', 'B-spline'], ['nurbs', 'NURBS', 'NURBS'], ['tspline', 'T-sp', 'T-spline']]; // (3.67) the Vector tool's Curve
  function vecKindNow() { var c = S.curveSt && S.curveSt.editing ? S.curveSt : null, v = S.vecSt && S.vecSt.editing ? S.vecSt : null; return c && c.kind ? c.kind : v ? 'bezier' : (INKOPT.vector.k || 'bezier'); }
  var QUICK2 = { // a second choice under the first: for the Lasso, what it picks (3.24.1; New / Add / Remove moved into its card)
    vector: ['vector', 'how', [['points', 'Points', 'Place points (Bézier: tap for sharp nodes, drag for smooth ones)'], ['trace', 'Trace', 'Draw over a sketch: a curve is fitted to it']]], // (3.67) only with Curve
    curve: ['curve', 'how', [['points', 'Points', 'Tap to place points'], ['trace', 'Trace', 'Draw over a sketch: a curve is fitted to it']]],
    lasso: ['lasso', 'm', [['part', 'Partly', 'Anything the loop touches'], ['most', 'Mostly', 'At least half inside the loop'], ['full', 'Fully', 'Only what is completely inside']]],
    nudge: ['nudge', 'w', [['thick', 'Thicker', 'Rub along a line: thicker there'], ['thin', 'Thinner', 'Rub along a line: thinner there'], ['taper', 'Taper', 'Taper: thin at both ends'], ['start', 'Start', 'Thin start'], ['end', 'End', 'Thin end'], ['swell', 'Swell', 'Swell: widest in the middle'], ['pinch', 'Pinch', 'Pinch: narrow in the middle'], ['even', 'Even', 'Even: one width all along']]] // (3.76, #279) only with Width
  };
  function snapToggle(k) { // (3.68) the snapping switch, or one kind (turning a kind on also turns snapping on)
    var sn = INKOPT.snap;
    if (k === 'on') sn.on = !sn.on; else if (!sn.on) { sn.on = true; sn[k] = true; } else sn[k] = sn[k] === false;
    applyInk(); savePref(); if (window.QNUsage) try { QNUsage.act('snap-' + k + (k === 'on' ? (sn.on ? '-on' : '-off') : '')); } catch (e) { /* analytics never get in the way */ }
    toast(k === 'on' ? (sn.on ? 'Snapping on' : 'Snapping off') : ({ n: 'Nodes', e: 'Edges', c: 'Centres', g: 'Grid', gd: 'Guides' }[k] + (sn.on && sn[k] !== false ? ': snaps' : ': off')));
  }
  function updatePenQuick() {
    var on = S.view === 'note' && !!S.cur && !!PREF.showTools, t = PREF.tool;
    var q = $('penQuick'), sized = on && (t === 'pen' || t === 'text') && !(shOn() && (S.shTap || $('tools').classList.contains('opts') && !S.cardAct));
    q.classList.toggle('hidden', !sized);
    placeMini(); // (3.76) the tabs' pill keeps clear of the rail and the workspace row
    var tq = $('toolQuick'), Q = on && !palMode() && QUICK[t]; // (3.75, #282) the palette holds the sub-tools
    actLit(); // (3.57) Voice and Transcribe are lit while their card is open (Voice: or a recording is on)
    tq.classList.toggle('hidden', !Q);
    if (Q) {
      var cur = INKOPT[Q[0]][Q[1]];
      tq.innerHTML = Q[2].map(function (v) { return '<button type="button" data-q="' + v[0] + '"' + (v[2] ? ' aria-label="' + v[2] + '" title="' + v[2] + '"' : '') + ' aria-pressed="' + (cur === v[0]) + '">' + v[1] + '</button>'; }).join('');
      tq.classList.toggle('grid2', t === 'curve' || t === 'vector' || (t === 'nudge' && INKOPT.nudge.m === 'width')); // (3.66) the Vector tool's six too // (3.42) six kinds in two columns, so the panel stays short under the rail
      var Q2 = QUICK2[t];
      if (t === 'vector') { Q2 = null; if (INKOPT.vector.m === 'curve') { var kn = vecKindNow(); tq.innerHTML += '<hr>' + VKINDS.map(function (v) { return '<button type="button" data-qk="' + v[0] + '" aria-label="' + v[2] + '" title="' + v[2] + '" aria-pressed="' + (kn === v[0]) + '">' + v[1] + '</button>'; }).join(''); Q2 = QUICK2.vector; } } // (3.67)
      if (t === 'nudge' && INKOPT.nudge.m !== 'width') Q2 = null; // (3.76, #279)
      if (t === 'lasso' && INKOPT.lasso.how === 'tap') { Q2 = null; tq.innerHTML += '<hr><span class="qhint">Tap picks one.<br>Hold adds it or takes it out.<br>Tap empty space: clear.</span>'; }
      if (Q2) { var c2 = INKOPT[Q2[0]][Q2[1]] || Q2[2][0][0]; tq.innerHTML += '<hr>' + Q2[2].map(function (v) { return '<button type="button" data-q2="' + v[0] + '" aria-label="' + v[2] + '" aria-pressed="' + (c2 === v[0]) + '">' + v[1] + '</button>'; }).join(''); }
      if (t === 'curve' && S.curveSt && S.curveSt.editing) tq.innerHTML += '<hr><button type="button" data-qc="done">' + (S.curveSt.building ? 'Finish' : 'Done') + '</button>';
      if (t === 'vector' || t === 'lasso') tq.innerHTML += '<hr><button type="button" data-qsnap aria-pressed="' + !!INKOPT.snap.on + '" title="Snapping: points, shapes and moved things land on nodes, edges, centres, the grid and guides (the card chooses which)">Snap</button>'; // (3.68)
      if (t === 'vector' && S.vecSt && S.vecSt.editing) tq.innerHTML += '<hr><button type="button" data-qv="done">' + (S.vecSt.build ? 'Finish' : 'Done') + '</button>';
      else if (t === 'vector' && S.curveSt && S.curveSt.editing) tq.innerHTML += '<hr><button type="button" data-qv="done">' + (S.curveSt.building ? 'Finish' : 'Done') + '</button>'; // (3.67) a curve of another kind
    }
    if (!sized) return;
    var inp = q.querySelector('input'), dot = q.querySelector('.pq-dot');
    q.dataset.mode = t;
    if (t === 'text') { // Text art: its size, and the font (tap to go to the next)
      var tx = INKOPT.text;
      inp.min = 10; inp.max = 200; inp.step = 1; inp.setAttribute('aria-label', 'Text size'); q.title = 'Text size; tap Aa for the next font';
      if (document.activeElement !== inp) inp.value = tx.fs;
      dot.className = 'pq-dot aa'; dot.innerHTML = '<span style="font-family:' + esc(tx.font) + '">Aa</span>';
      return;
    }
    var pen = INKOPT.pen, wpx = Math.max(2, Math.min(22, pen.s * ((window.QNInk.BRUSH[pen.b] || {}).size || 1.6)));
    inp.min = 1; inp.max = SIZE_MAX(); inp.step = 0.5; inp.setAttribute('aria-label', 'Pen size'); q.title = 'Pen size and colour: tap the dot for colours, double-tap the slider for bigger sizes';
    if (document.activeElement !== inp) inp.value = pen.s;
    dot.className = 'pq-dot';
    dot.innerHTML = '<i style="width:' + wpx + 'px;height:' + wpx + 'px;background:' + (pen.c === 'ink' ? 'var(--ink)' : pen.c) + '"></i>';
  }
  $('penQuick').addEventListener('input', function (e) {
    if ($('penQuick').dataset.mode === 'text') {
      INKOPT.text.fs = +e.target.value; inkSoon();
      var ts = $('tools').querySelector('[data-k=text][data-f=fs]'); if (ts) ts.value = INKOPT.text.fs;
      return;
    }
    INKOPT.pen.s = +e.target.value; inkSoon(true);
    var s = $('tools').querySelector('[data-k=pen][data-f=s]'); if (s) s.value = Math.round(INKOPT.pen.s);
  });
  // Tap the pen's dot for its colours (3.18): a small card beside it.
  function penColours() {
    var pop = $('penColPop');
    if (!pop) { pop = document.createElement('div'); pop.id = 'penColPop'; pop.className = 'pop hidden'; pop.setAttribute('data-keeps-text', ''); document.body.appendChild(pop);
      pop.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      pop.addEventListener('click', function (e) {
        var ey = e.target.closest('[data-eyek]');
        if (ey) { eyedrop(function (c) { INKOPT.pen.c = c; noteColour(c); applyInk(); savePref(); updatePenQuick(); pop.classList.add('hidden'); if (!$('penOpts').classList.contains('hidden') && PREF.tool === 'pen') setTool('pen'); }); return; }
        var an = e.target.closest('[data-anyc]'); if (an) { pop.classList.add('hidden'); colourPop($('penQuick'), shTarget('@pen', an)); return; } // (3.79)
        var b = e.target.closest('[data-sw]'); if (!b) return;
        INKOPT.pen.c = b.dataset.c; noteColour(b.dataset.c); applyInk(); savePref(); updatePenQuick(); pop.classList.add('hidden');
        if (!$('penOpts').classList.contains('hidden') && PREF.tool === 'pen') setTool('pen');
      });
      document.addEventListener('pointerdown', function (e) { if (!pop.classList.contains('hidden') && !e.target.closest('#penColPop, #penQuick')) pop.classList.add('hidden'); }, true);
    }
    if (!pop.classList.contains('hidden')) { pop.classList.add('hidden'); return; }
    pop.innerHTML = swatches(INKOPT.pen.c, 'pen');
    var r = $('penQuick').getBoundingClientRect();
    pop.style.left = (r.right + 10) + 'px'; pop.style.top = ''; pop.style.bottom = (innerHeight - r.bottom) + 'px';
    pop.classList.remove('hidden');
  }
  var pqTap = 0;
  $('penQuick').querySelector('input').addEventListener('pointerdown', function () { // double-tap: sizes up to 120, or back to 24
    if ($('penQuick').dataset.mode === 'text') return;
    var now = Date.now();
    if (now - pqTap < 330) {
      PREF.bigSize = SIZE_MAX() <= 24; if (!PREF.bigSize && INKOPT.pen.s > 24) INKOPT.pen.s = 24;
      applyInk(); savePref(); updatePenQuick(); pqTap = 0;
      toast(PREF.bigSize ? 'Bigger sizes: up to 120' : 'Sizes up to 24', null, null, 1800); return;
    }
    pqTap = now;
  });
  $('penQuick').addEventListener('click', function (e) {
    if ($('penQuick').dataset.mode !== 'text' && e.target.closest('.pq-dot')) { penColours(); return; }
    if ($('penQuick').dataset.mode !== 'text' || !e.target.closest('.pq-dot')) return;
    var TF2 = TFONTS.concat(userFonts.map(fontCss)), i = TF2.indexOf(INKOPT.text.font);
    INKOPT.text.font = TF2[(i + 1) % TF2.length]; applyInk(); savePref(); updatePenQuick();
    if (!$('penOpts').classList.contains('hidden')) setTool('text');
  });
  $('toolQuick').addEventListener('pointerdown', function (e) { e.stopPropagation(); if (e.target.closest('button')) e.preventDefault(); });
  $('toolQuick').addEventListener('click', function (e) {
    var b2 = e.target.closest('[data-q2]'), Q2 = QUICK2[PREF.tool];
    if (b2 && Q2) { INKOPT[Q2[0]][Q2[1]] = b2.dataset.q2; applyInk(); savePref(); if (PREF.tool === 'vector' && S.canvas) S.canvas.ink().vectorAct('how', b2.dataset.q2); if (!$('penOpts').classList.contains('hidden')) setTool(PREF.tool); else updatePenQuick(); return; }
    var bk = e.target.closest('[data-qk]'); if (bk) { INKOPT.vector.k = bk.dataset.qk; applyInk(); savePref(); if (S.canvas) S.canvas.ink().vectorAct('kind', bk.dataset.qk); if (!$('penOpts').classList.contains('hidden')) setTool(PREF.tool); else updatePenQuick(); return; } // (3.67)
    var bc = e.target.closest('[data-qc]'); if (bc && S.canvas) { S.canvas.ink().curveAct(bc.dataset.qc); return; }
    var bv = e.target.closest('[data-qv]'); if (bv && S.canvas) { S.canvas.ink().vectorAct(bv.dataset.qv); return; }
    if (e.target.closest('[data-qsnap]')) { snapToggle('on'); if (!$('penOpts').classList.contains('hidden')) setTool(PREF.tool); else updatePenQuick(); return; } // (3.68)
    var b = e.target.closest('[data-q]'), Q = QUICK[PREF.tool]; if (!b || !Q) return;
    INKOPT[Q[0]][Q[1]] = b.dataset.q; applyInk(); savePref();
    if (PREF.tool === 'curve' && Q[1] === 'k' && S.canvas) S.canvas.ink().curveAct('kind', b.dataset.q);
    if (PREF.tool === 'vector' && S.canvas) S.canvas.ink().vectorAct('mode', b.dataset.q);
    if (!$('penOpts').classList.contains('hidden')) setTool(PREF.tool); else updatePenQuick();
  });
  $('penQuick').addEventListener('pointerdown', function (e) { e.stopPropagation(); if (e.target.closest('.pq-dot')) e.preventDefault(); });
  // The drawing tools live behind one button, so a note opens as a plain page, like Keep.
  function showTools(on) {
    PREF.showTools = !!on; savePref();
    $('tools').classList.toggle('hidden', !on);
    $('toolsBtn').setAttribute('aria-pressed', on ? 'true' : 'false');
    if (!on && PREF.tool !== 'type') setTool('type');
    if (!on) { $('layersPanel').classList.add('hidden'); layersBtn(); showOpts(false); }
    updatePenQuick();
    if (S.canvas) requestAnimationFrame(S.canvas.relayout);
    if (on && (PREF.tl || 'rail') === 'ws') setTimeout(function () { if (S.canvas && S.canvas.clearTop) S.canvas.clearTop(); }, 60); // (#272)
  }
  $('toolsBtn').onclick = function () {
    if (S.canvas && S.canvas.lineage()) { // (3.84) in Lineage the tool bar starts closed; this only shows or hides it there
      if (!PREF.showTools) showTools(true);
      var on = document.body.classList.toggle('lin-tools'); $('toolsBtn').setAttribute('aria-pressed', on ? 'true' : 'false'); return;
    }
    showTools(!PREF.showTools);
  };
  // (3.84) A tool tapped in Lineage: the card in hand opens on the canvas and the tool is ready there (Text types in the card itself).
  document.addEventListener('click', function (e) {
    if (!S.canvas || !S.canvas.lineage() || !e.target.closest) return; var b = e.target.closest('#tools [data-tool], #tools [data-act], .tlx [data-tool], .tl-wheel [data-tool], .tl-puck [data-tool], .tl-radial [data-tool]'); if (!b) return;
    if (b.dataset.tool === 'type') { e.preventDefault(); e.stopImmediatePropagation(); S.canvas.linType(); return; }
    S.canvas.linCanvas();
  }, true);
  // ---------- Smoothness meter (3.38) ----------
  // Counts screen frames: frames a second, the longest gap between frames, and how many frames were late (over 50 ms)
  // in the last 5 seconds, plus what was happening (tool, note size). Always measured lightly; shown when turned on.
  var Meter = (function () {
    var gaps = [], last = 0, el = null, on = false, worst = { ms: 0, at: '' }, longT = 0;
    // Smoothness first: while the pen or a finger is working, if many frames come late again and again, the app's own
    // movement (Settings › Look › Motion) is turned off for now, so the pen keeps the time it needs.
    var downs = 0, upAt = 0, slowRuns = 0, eased = false, checkAt = 0;
    document.addEventListener('pointerdown', function () { downs++; }, true);
    ['pointerup', 'pointercancel'].forEach(function (t) { document.addEventListener(t, function () { downs = Math.max(0, downs - 1); upAt = performance.now(); }, true); });
    function busyNow(t) { return downs > 0 || t - upAt < 600; }
    function ease(t) {
      if (eased || PREF.smoothFirst === false || t - checkAt < 1000) return;
      checkAt = t;
      var x = stats(); if (!x || !busyNow(t)) { slowRuns = 0; return; }
      var recent = gaps.filter(function (g) { return g[0] > t - 1000; }), late = recent.filter(function (g) { return g[1] > 34; }).length;
      slowRuns = recent.length > 5 && late / recent.length > 0.3 ? slowRuns + 1 : 0;
      if (slowRuns >= 3 && (PREF.motion || 'gentle') !== 'off') {
        eased = true; document.documentElement.dataset.motion = 'off';
        toast('Things were slow, so the app\'s own movement is off for now to keep drawing smooth. Settings › Smoothness.', null, null, 4500);
      }
    }
    function what() {
      var t = (PREF && PREF.tool) || '', n = S.cur, items = 0;
      try { if (S.canvas && S.canvas.ink) S.canvas.ink().layers().forEach(function (l) { items += l.n; }); } catch (e) {}
      return t + (n ? ', ' + items + ' things on the page' : ', list');
    }
    function tick(t) {
      if (last) { var g = t - last; gaps.push([t, g]); if (g > worst.ms && !document.hidden && !(QNPerf.quiet && QNPerf.quiet(last, t))) worst = { ms: Math.round(g), at: what() }; /* (3.67, #249) not while the feedback picture is made: that was the "13.7 s with the Curve tool" */ if (g < 1000 && busyNow(t)) QNPerf.rec(0, g); } // (3.44.1) the speed log: frames while the pen or a finger is working
      last = t; while (gaps.length && gaps[0][0] < t - 5000) gaps.shift();
      if (on && el && (!tick.n || t - tick.n > 500)) { tick.n = t; el.innerHTML = line(); }
      ease(t);
      requestAnimationFrame(tick);
    }
    function stats() {
      if (gaps.length < 2) return null;
      var span = gaps[gaps.length - 1][0] - gaps[0][0] + gaps[0][1], mx = 0, late = 0;
      gaps.forEach(function (g) { mx = Math.max(mx, g[1]); if (g[1] > 50) late++; });
      return { fps: Math.round(gaps.length * 1000 / Math.max(1, span)), max: Math.round(mx), late: late };
    }
    function line() { var x = stats(); if (!x) return '…'; var c = x.fps >= 50 && x.max < 50 ? 'ok' : x.fps >= 30 ? 'meh' : 'bad'; return '<i class="' + c + '"></i>' + x.fps + ' fps · longest ' + x.max + ' ms' + (x.late ? ' · ' + x.late + ' late' : ''); }
    try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (e) { if (QNPerf.quiet && QNPerf.quiet(e.startTime, e.startTime + e.duration)) return; longT++; QNPerf.rec(4, e.duration); }); }).observe({ entryTypes: ['longtask'] }); } catch (e) {}
    document.addEventListener('visibilitychange', function () { last = 0; });
    requestAnimationFrame(tick);
    return {
      show: function (v) {
        on = !!v;
        if (on && !el) { el = document.createElement('div'); el.id = 'qnMeter'; el.setAttribute('aria-live', 'off'); document.body.appendChild(el); }
        if (el) el.classList.toggle('hidden', !on);
      },
      summary: function () {
        var x = stats();
        return (x ? x.fps + ' fps now, longest ' + x.max + ' ms, ' + x.late + ' late in 5 s' : 'not measured') +
          (worst.ms ? '; worst since opening ' + worst.ms + ' ms (' + worst.at + ')' : '') + (longT ? '; ' + longT + ' long tasks' : '') +
          '; ' + (navigator.hardwareConcurrency || '?') + ' cores, ' + (navigator.deviceMemory || '?') + ' GB' +
          '; page picture ' + (window.QNInk && window.QNInk.pictureAuto() ? 'on' : 'off') + (eased ? '; motion eased' : '');
      }
    };
  })();
  if (PREF.meter) Meter.show(true);
  function applyPicture() {
    window.QNInkPicture = PREF.pic || 'auto';
    if (S.canvas && S.canvas.ink && S.canvas.ink().picture) S.canvas.ink().picture(window.QNInk.pictureAuto());
  }
  window.QNInkPicture = PREF.pic || 'auto';
  function savePref() { try { localStorage.setItem('qn-pen', JSON.stringify(PREF)); } catch (e) {} if (window.QNUsage) QNUsage.prefChanged(); }
  applyToolOrder();
  setTimeout(function () { showTools(PREF.showTools); }, 0);
  // What the pen tells the app: write on the square to see pressure and tilt.
  function penCheck() {
    showOpts(false);
    openSheet('<h2>Check my pen</h2><p>Write or press on the square with your pen.</p>' +
      '<div id="pcPad" style="height:180px;border-radius:14px;background:var(--field);touch-action:none;display:grid;place-items:center;color:var(--muted);font-size:14px">Write here</div>' +
      '<p id="pcOut" style="font-size:14px;line-height:1.6;margin-top:10px">Pressure: –<br>Tilt: –</p><div class="row"><button type="button" data-act="close">Done</button></div>');
    var seen = { pr: false, tilt: false }, pad = $('pcPad');
    function show(e) {
      if (e.pointerType !== 'pen') { $('pcOut').innerHTML = 'That was a ' + (e.pointerType === 'touch' ? 'finger' : e.pointerType) + '; use the pen.'; return; }
      var pr = e.pressure, alt = e.altitudeAngle, tx = e.tiltX || 0, ty = e.tiltY || 0;
      if (pr > 0 && pr !== 0.5) seen.pr = true;
      if (tx || ty || (alt != null && alt < Math.PI / 2 - 0.01)) seen.tilt = true;
      $('pcOut').innerHTML = 'Pressure: ' + (seen.pr ? 'yes, ' + Math.round(pr * 100) + '%' : 'not reported (or still testing)') +
        '<br>Tilt: ' + (seen.tilt ? 'yes, ' + Math.round(alt != null ? 90 - alt * 180 / Math.PI : Math.max(Math.abs(tx), Math.abs(ty))) + '° from upright' : 'not reported by this pen (tilt settings will do nothing)');
    }
    pad.addEventListener('pointerdown', function (e) { pad.setPointerCapture(e.pointerId); show(e); });
    pad.addEventListener('pointermove', function (e) { if (e.buttons || e.pressure) show(e); });
  }
  // The settings card opens beside the tool, when the chosen tool is tapped again.
  function placeOpts() { if (shOn()) return shPlace(); placeOpts0(); palPlace(); cardOnScreen(); }
  // (3.51, #137) With the bars movable, the card can be asked to open where there is no room (a rail moved low, a narrow
  // phone): slide it back onto the screen, and never taller than the screen. A card moved by hand is placed by its own rules.
  function cardOnScreen() {
    var c = $('penOpts'); if (!$('tools').classList.contains('opts') || c.classList.contains('mv-free')) return;
    var W = innerWidth, H = innerHeight, fixed = getComputedStyle(c).position === 'fixed', o = fixed ? { left: 0, top: 0 } : $('tools').getBoundingClientRect();
    function box() { return { left: o.left + c.offsetLeft, top: o.top + c.offsetTop, width: c.offsetWidth, height: c.offsetHeight }; } // not the rect: the card may be mid pop-in (scaled)
    var r = box(); if (!r.width) return;
    if (r.height > H - 16) { c.style.maxHeight = (H - 16) + 'px'; r = box(); }
    var x = Math.max(8, Math.min(W - 8 - r.width, r.left)), y = Math.max(8, Math.min(H - 8 - r.height, r.top));
    if (Math.abs(x - r.left) > 0.5) { c.style.left = Math.round(x - o.left) + 'px'; c.style.right = 'auto'; }
    if (Math.abs(y - r.top) > 0.5) { c.style.top = Math.round(y - o.top) + 'px'; c.style.bottom = 'auto'; }
  }
  function placeOpts0() {
    var card0 = $('penOpts');
    if ((PREF.tl || 'rail') === 'ws') { // (3.41) a fixed-size panel beside the tool; scroll inside it for every sub-tool
      var col = $('tools').querySelector('.tl-wscol'), tb = col && ((S.cardAct && col.querySelector('.tlb[data-act="' + S.cardAct + '"]')) || col.querySelector('.tlb[aria-pressed="true"]')), cr = col ? col.getBoundingClientRect() : { right: 60 }, br = tb ? tb.getBoundingClientRect() : cr;
      var onR = (cr.left + cr.right) / 2 > innerWidth / 2; // (3.62) a rail moved to the right half: the card opens on its left
      if (lies(cr)) { card0.style.height = ''; return placeFloat(cr); } // (3.97, #331)
      var pw = Math.min(TL.dev.indexOf('phone') === 0 ? 240 : 280, onR ? cr.left - 24 : innerWidth - cr.right - 24), ph2 = Math.min(TL.dev.indexOf('phone') === 0 ? 320 : 380, innerHeight - 40);
      card0.style.position = 'fixed'; card0.style.right = 'auto'; card0.style.bottom = 'auto'; card0.style.width = pw + 'px'; card0.style.height = ph2 + 'px'; card0.style.maxHeight = ph2 + 'px';
      card0.style.left = Math.round(onR ? cr.left - 10 - pw : cr.right + 10) + 'px';
      card0.style.top = Math.round(Math.max(20, Math.min(innerHeight - ph2 - 20, br.top + br.height / 2 - ph2 / 2))) + 'px';
      return;
    }
    card0.style.height = '';
    if ((PREF.tl || 'rail') !== 'rail' && typeof tlAnchor === 'function') {
      var an = tlAnchor() || ($('tools').querySelector('.tlx') || card0).getBoundingClientRect();
      return placeFloat(an);
    }
    ['position', 'width', 'left', 'right', 'bottom', 'maxHeight'].forEach(function (k) { card0.style[k] = ''; });
    var tr0 = mvShown($('tools').querySelector('.tool-row')); if (lies(tr0)) return placeFloat(tr0); // (3.97, #331)
    var on = (S.cardAct && $('tools').querySelector('.tool-row [data-act="' + S.cardAct + '"]')) || $('tools').querySelector('.tool[aria-pressed="true"]'), card = $('penOpts');
    card.style.top = on ? Math.max(0, on.offsetTop - $('tools').querySelector('.tool-row').scrollTop - 8) + 'px' : '0px';
  }
  function showOpts(on) {
    if (on && S.cardAct) setTool(PREF.tool); // (3.57) the Voice or Transcribe card was open: the tool's own card replaces it
    else if (on && (PREF.tool === 'type' || PREF.tool === 'paper' || PREF.tool === 'vector') && !$('tools').classList.contains('opts')) setTool(PREF.tool); // the Text card: for the box in use now (3.28)
    if (!on && S.cardAct) { S.cardAct = null; actLit(); }
    $('tools').classList.toggle('opts', !!on);
    if (on) { oneCard('opts'); if (shOn() && !SH.map) shTake(shTool()); placeOpts(); } else if (SH.map) { shPop(null); SH.arr = null; SH.open = 0; }
    fmtShelf(); if (shOn()) updatePenQuick(); // (3.79) the size slider on the page is on the shelf
  }
  // (3.57, #223) One card or panel at a time: opening a tool card, the Colours card, Layers or History closes the one open.
  function oneCard(keep) {
    if (keep !== 'opts' && $('tools').classList.contains('opts')) showOpts(false);
    if (keep !== 'col') { var cp = document.querySelector('.tl-colpop'); if (cp) cp.remove(); }
    if (keep !== 'layers' && !$('layersPanel').classList.contains('hidden')) { $('layersPanel').classList.add('hidden'); layersBtn(); }
    if (keep !== 'hist' && !$('histPanel').classList.contains('hidden')) toggleHist(false);
    if (!$('pop').classList.contains('hidden') && $('pop').dataset.from === 'tools') $('pop').classList.add('hidden');
  }
  // (3.57) A card for a button that is not a tool (Voice, Transcribe): it opens in the tool card's place, beside the button.
  function actCard(act, html) {
    S.cardAct = act; shScroll();
    $('penOpts').innerHTML = '<div class="ohead"><b>' + html[0] + '</b><button type="button" data-act="side" title="Move the tools to the other side" aria-label="Move the tools to the other side">⇄</button>' +
      '<button type="button" data-act="closeopts" aria-label="Close">×</button></div>' + html[1]; palettize(null);
    $('tools').classList.add('opts'); if (shOn() && !SH.map) shTake(act); oneCard('opts'); actLit(); placeOpts(); fmtShelf();
  }
  function actLit() {
    document.querySelectorAll('[data-act=voice]').forEach(function (b) { b.setAttribute('aria-pressed', String(S.cardAct === 'voice' || !!V.on)); });
    document.querySelectorAll('[data-act=transcribe]').forEach(function (b) { b.setAttribute('aria-pressed', String(S.cardAct === 'transcribe' || !!T.on)); });
  }
  // ---------- (3.75, #282/#284) One palette per tool: one tap opens the tool's sub-tools and its settings together ----------
  // Settings › Look › Palette: Beside (by the tools), Sheet (along the bottom on a phone), Bar (a slim bar; each settings
  // group pops up from it), or As before (the quick panel, and the card on a second tap). The card's own html is regrouped:
  // what comes before its first heading = the sub-tools (on top); each heading starts a tab; help text goes behind an i.
  var PALREN = { 'My tips & lines': 'Line & tips', 'Speed, taper and minimum size': 'Speed & taper', 'Tilt': 'Tilt', 'Stroke and fill': 'Stroke & fill', 'Belongs to an artboard when': 'Belongs when' };
  function mirChip(both) { // (3.85) the mirror line's button, in Guides, Pen and Vector
    var n = S.canvas ? S.canvas.ink().mirrorState() : 0, c = function (v, t, on, tip) { return '<button type="button" class="ochip" data-mir="' + v + '" aria-pressed="' + on + '" title="' + tip + '">' + t + '</button>'; };
    return c('on', 'Mirror', !!n, 'What you draw on one side of a line shows on the other side too') + (both && n ? c('4', '4 sides', n === 4, 'Two mirror lines, one across the other') : '');
  }
  var PALTOP = { vector: ['Kind'] }; // groups that are sub-tools too (the old quick panel had them)
  function palMode() { var m = PREF.palLay || 'shelves'; /* (3.78.1) its own place: PREF.pal holds the colour palettes */ return m === 'off' ? '' : m; }
  function palPhone() { return (TL.dev || '').indexOf('phone') === 0 || innerWidth < 700; }
  function palettize(t) {
    var card = $('penOpts'), m = palMode(), pop = $('palPop');
    if (m === 'shelves') { // (3.79) taken apart only while it shows
      if (pop) { pop.innerHTML = ''; pop.classList.add('hidden'); }
      S.rawCard = card.innerHTML; SH.map = null; card.classList.remove('pal');
      if ($('tools').classList.contains('opts')) shTake(t || S.cardAct); else { card.classList.remove('shv'); card.dataset.pal = ''; }
      return;
    }
    if (card.classList.contains('shv')) { card.classList.remove('shv', 'edit'); SH.map = null; }
    if (pop) { pop.innerHTML = ''; pop.classList.add('hidden'); }
    var on = !!m && !S.cardAct && !!card.firstElementChild;
    card.classList.toggle('pal', on); card.dataset.pal = on ? m : '';
    if (!on) return;
    var head = card.querySelector('.ohead'), kids = [].slice.call(card.children).filter(function (e) { return e !== head; });
    var secs = [{ n: '', els: [], help: [] }];
    kids.forEach(function (e) {
      if (e.classList.contains('olabel') || e.classList.contains('osec')) { var sm = e.querySelector('small'), nm = (sm ? e.textContent.replace(sm.textContent, '') : e.textContent).trim(); secs.push({ n: PALREN[nm] || nm, raw: nm, head: e, els: [], help: [] }); return; }
      var ctl = e.querySelector('button, input, select, textarea, canvas, [contenteditable], .swatch, [data-sw]'), tx = e.textContent.trim();
      (!ctl && (tx.length > 30 || e.querySelector('.where')) ? secs[secs.length - 1].help : secs[secs.length - 1].els).push(e);
    });
    var top = secs[0], rest = [];
    secs.slice(1).forEach(function (s) {
      if ((PALTOP[t] || []).indexOf(s.raw) >= 0 || !s.els.length) { if (s.els.length && s.head) top.els.push(s.head); top.els = top.els.concat(s.els); top.help = top.help.concat(s.help); }
      else rest.push(s);
      if (s.head && s.head.parentNode && top.els.indexOf(s.head) < 0) s.head.remove();
    });
    var ed = t === 'vector' && S.vecSt && S.vecSt.editing ? ['qv', S.vecSt.build ? 'Finish' : 'Done'] : (t === 'vector' || t === 'curve') && S.curveSt && S.curveSt.editing ? [t === 'vector' ? 'qv' : 'qc', S.curveSt.building ? 'Finish' : 'Done'] : null;
    var sub = document.createElement('div'); sub.className = 'psub';
    top.els.forEach(function (e) { sub.appendChild(e); });
    if (ed) sub.insertAdjacentHTML('beforeend', '<div class="grp"><button type="button" class="ochip pdone" data-' + ed[0] + '="done">' + ed[1] + '</button></div>');
    var tabs = document.createElement('div'); tabs.className = 'ptabs';
    var cur = Math.min((PREF.palTab || {})[t] || 0, Math.max(0, rest.length - 1)), anyHelp = top.help.length || rest.some(function (s) { return s.help.length; });
    tabs.innerHTML = rest.map(function (s, i) { return '<button type="button" data-ptab="' + i + '" aria-pressed="' + (i === cur) + '">' + esc(s.n) + (m === 'bar' ? ' ▾' : '') + '</button>'; }).join('') +
      '<span class="pgap"></span>' + (anyHelp ? '<button type="button" class="pinfo" data-pinfo aria-label="About these settings" title="About these settings" aria-pressed="' + !!S.palInfo + '">i</button>' : '') +
      (m === 'bar' ? '<button type="button" class="pclose" data-act="closeopts" aria-label="Close">×</button>' : '');
    var help = document.createElement('div'); help.className = 'phelp';
    top.help.forEach(function (e) { help.appendChild(e); });
    rest.forEach(function (s, i) { s.help.forEach(function (e) { e.dataset.psec = i; help.appendChild(e); }); });
    var pane = document.createElement('div'); pane.className = 'ppane';
    rest.forEach(function (s, i) { var d = document.createElement('div'); d.className = 'psec'; d.dataset.psec = i; s.els.forEach(function (e) { d.appendChild(e); }); pane.appendChild(d); });
    if (head && m !== 'bar') {
      var side = head.querySelector('[data-act=side]');
      head.insertBefore(document.createRange().createContextualFragment('<button type="button" data-pfold aria-label="' + (PREF.palFold ? 'Show the settings' : 'Only the sub-tools') + '" title="' + (PREF.palFold ? 'Show the settings' : 'Only the sub-tools') + '">' + (PREF.palFold ? '▴' : '▾') + '</button>'), side);
      if (anyHelp) head.insertBefore(tabs.querySelector('.pinfo'), head.querySelector('[data-pfold]'));
    }
    if (head && m === 'bar') head.style.display = 'none';
    card.appendChild(sub);
    if (rest.length || m === 'bar') card.appendChild(tabs);
    if (m === 'bar') {
      if (!pop) { pop = document.createElement('div'); pop.id = 'palPop'; pop.className = 'pal-pop hidden'; $('tools').appendChild(pop); }
      pop.appendChild(help); pop.appendChild(pane);
    } else { card.appendChild(help); card.appendChild(pane); }
    card.classList.toggle('pfold', !!PREF.palFold && m !== 'bar');
    palShow();
  }
  function palShow() {
    var card = $('penOpts'), m = palMode(), t = PREF.tool; if (!card.classList.contains('pal')) return;
    var cur = Math.min((PREF.palTab || {})[t] || 0, Math.max(0, card.querySelectorAll('[data-ptab]').length - 1)), box = m === 'bar' ? $('palPop') : card;
    card.querySelectorAll('[data-ptab]').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.dataset.ptab === cur && (m !== 'bar' || !!S.palPop))); });
    card.querySelectorAll('[data-pinfo]').forEach(function (b) { b.setAttribute('aria-pressed', String(!!S.palInfo)); });
    if (!box) return;
    box.querySelectorAll('.psec').forEach(function (d) { d.hidden = +d.dataset.psec !== cur; });
    var hp = box.querySelector('.phelp'), seen = 0;
    if (hp) { [].forEach.call(hp.children, function (e) { var sh = e.dataset.psec == null || +e.dataset.psec === cur; e.hidden = !sh; if (sh) seen++; }); hp.hidden = !S.palInfo || !seen; }
    if (m === 'bar') $('palPop').classList.toggle('hidden', !S.palPop || (!box.querySelector('.psec') && !(S.palInfo && seen)));
  }
  function palTab(i) {
    var t = PREF.tool, m = palMode(); PREF.palTab = PREF.palTab || {};
    if (m === 'bar' && S.palPop && (PREF.palTab[t] || 0) === i) S.palPop = false; else { PREF.palTab[t] = i; S.palPop = true; }
    savePref(); palShow(); palPlace();
    var pane = (m === 'bar' ? $('palPop') : $('penOpts')).querySelector('.ppane'); if (pane) pane.scrollTop = 0;
  }
  // Where it sits. Beside: by the tools; Sheet: along the bottom on a phone (beside on a tablet); Bar: under the workspace
  // row on a tablet, above the bottom buttons on a phone, with the group's settings popping up from its button.
  function palPlace() {
    var c = $('penOpts'), m = palMode(); if (!m || !c.classList.contains('pal') || !$('tools').classList.contains('opts')) return;
    var lay = PREF.tl || 'rail', W = innerWidth, H = innerHeight, ph = palPhone();
    var col = lay === 'ws' ? $('tools').querySelector('.tl-wscol') : lay === 'rail' ? $('tools').querySelector('.tool-row') : null;
    if (!col || (m === 'beside' && c.classList.contains('mv-free'))) { c.style.maxHeight = Math.round(H * (ph ? 0.6 : 0.72)) + 'px'; return; }
    var r = col.getBoundingClientRect(), onR = (r.left + r.right) / 2 > W / 2, sx = c.style, flat = lies(r), low = r.top > H / 2;
    ['left', 'right', 'top', 'bottom', 'height', 'width', 'maxHeight'].forEach(function (k) { sx[k] = ''; });
    sx.position = 'fixed'; if (flat && m !== 'bar') return placeFloat(r); // (3.97, #331)
    var pqs = flat && !mvFree($('penQuick')) && mvShown($('penQuick')), L = flat ? (pqs ? Math.round(pqs.right + 8) : 8) : onR ? 8 : Math.round(r.right + 8), R = onR && !flat ? Math.round(W - r.left + 8) : 8;
    if (m === 'bar') {
      sx.left = L + 'px'; sx.right = R + 'px'; sx.width = 'auto';
      if (ph || flat && low) { sx.bottom = (flat && low ? Math.round(H - r.top + 8) : 76) + 'px'; sx.top = 'auto'; }
      else { var wt = $('tools').querySelector('.tl-wstop'), wr = wt && wt.getBoundingClientRect(); sx.top = Math.round(flat ? r.bottom + 8 : lies(wr) ? wr.bottom + 8 : Math.max(8, r.top - 56)) + 'px'; }
      var pop = $('palPop'); if (!pop || pop.classList.contains('hidden')) return;
      var br = c.getBoundingClientRect(), tb = c.querySelector('[data-ptab][aria-pressed=true]') || c.querySelector('.pinfo'), tr = tb ? tb.getBoundingClientRect() : br, pw = Math.min(320, W - 16);
      pop.style.width = pw + 'px'; pop.style.left = Math.round(Math.max(8, Math.min(W - pw - 8, ph ? tr.left - 16 : tr.right - pw))) + 'px';
      if (ph) { pop.style.top = ''; pop.style.bottom = Math.round(H - br.top + 8) + 'px'; pop.style.maxHeight = Math.round(Math.min(H * 0.5, br.top - 70)) + 'px'; }
      else { pop.style.bottom = ''; pop.style.top = Math.round(br.bottom + 8) + 'px'; pop.style.maxHeight = Math.round(H - br.bottom - 24) + 'px'; }
      return;
    }
    if (m === 'sheet' && ph) { sx.left = L + 'px'; sx.right = R + 'px'; sx.width = 'auto'; sx.top = 'auto'; sx.bottom = '8px'; sx.maxHeight = Math.round(H * 0.5) + 'px'; return; }
    var w = Math.max(220, Math.min(ph ? 300 : 340, (onR ? r.left : W - r.right) - 18));
    sx.width = w + 'px'; sx.maxHeight = Math.round(H * (ph ? 0.6 : 0.72)) + 'px';
    sx.left = Math.round(onR ? r.left - 10 - w : r.right + 10) + 'px';
    var h = c.offsetHeight; sx.top = Math.round(Math.max(8, Math.min(H - h - 8, r.top - 10))) + 'px';
  }
  // Pen hover on the i shows the help while the pen is over it (#284: "tap or hover").
  $('tools').addEventListener('pointerover', function (e) { if (e.pointerType === 'pen' && e.target.closest('[data-pinfo]') && !S.palInfo) { S.palInfo = 'hover'; palShow(); if (palMode() === 'bar') { S.palPop = true; palShow(); palPlace(); } } });
  $('tools').addEventListener('pointerout', function (e) { if (e.pointerType === 'pen' && S.palInfo === 'hover' && e.target.closest('[data-pinfo]')) { S.palInfo = false; palShow(); } });
  // ---------- Shelves (3.79): a tool's sub-tools on narrow shelves beside the rail ----------
  // The card of a tool is still made by setTool (its buttons and sliders, and everything they do, are unchanged). Its
  // controls are then taken apart and put on shelves: the primary (always there while the tool is open) and up to four
  // more, opened by the arrows at its foot. One at a time, unless pinned. SHELF says what sits where at first; what the
  // user changes is kept on this device in PREF.shelf: `order` (which control on which shelf, per tool) and `dev` (per
  // layout and kind of screen, per tool: w columns, h height, pin, at = the place). Nothing goes into a note.
  var SHI = {
    pcadd: '<circle cx="12" cy="12" r="8.500" stroke-dasharray="3 2.300"/><path d="M12 8.500v7M8.500 12h7"/>', pcpal: '<path d="M12 3.500a8.500 8.500 0 1 0 0 17c1.600 0 2-1 1.600-2.100-.5-1.500.4-2.600 1.900-2.600h1.900c1.900 0 3.100-1.300 3.100-3.300C20.500 7.500 16.700 3.500 12 3.500z"/><circle cx="8" cy="11" r="1"/><circle cx="11" cy="7.700" r="1"/><circle cx="15.300" cy="8.700" r="1"/>',
    pen: '<path d="M3 18C8 4 12 22 21 6" stroke-width="2.2"/>',
    pencil: '<path d="M3 18C8 4 12 22 21 6" stroke-width="2.6" stroke-dasharray="1.2 1.1" stroke-linecap="butt" opacity=".75"/>',
    marker: '<path d="M4 17C9 5 13 20 20 8" stroke-width="5.5"/>',
    brush: '<path d="M2 18C7 2 10 21 22 5C15 18 8 27 2 18Z" fill="currentColor" stroke="none"/>',
    hi: '<path d="M3 12H21" stroke="#f2c94c" stroke-width="10" stroke-linecap="butt"/><path d="M6 12H18" stroke-width="1.6"/>',
    opac: '<circle cx="12" cy="12" r="7.5"/><path d="M12 4.5a7.5 7.5 0 0 1 0 15Z" fill="currentColor"/>',
    smooth: '<path d="M2 15l3-5 3 5 3-5" stroke-width="1.4" opacity=".55"/><path d="M12 12C15 5 18 19 22 11" stroke-width="2.2"/>',
    stab: '<circle cx="6" cy="17" r="2.5"/><path d="M8 15L17 6" stroke-dasharray="2 2.2"/><path d="M14 5.5h3.5V9"/>',
    avg: '<path d="M2 14l3-6 3 8 3-9 3 9 3-8 4 6" stroke-width="1.2" opacity=".55"/><path d="M2 12.5H22" stroke-width="2.2"/>',
    hold: '<path d="M4 17C1 8 8 3 14 5" stroke-dasharray="2 2.2"/><rect x="10" y="10" width="11" height="11" rx="1"/>',
    plain: '<path d="M4 12H20" stroke-width="2.6"/>',
    tipadd: '<circle cx="9" cy="14" r="5.5"/><path d="M18 3.5v7M14.5 7h7"/>',
    lineadd: '<path d="M2 15l3-3 3 3 3-3 3 3"/><path d="M18 3.5v7M14.5 7h7"/>',
    th: '<path d="M3 12C9 11 15 8 21 6V18C15 16 9 13 3 12Z" fill="currentColor" stroke="none"/>',
    po: '<circle cx="12" cy="15.5" r="5.5"/><path d="M12 10a5.5 5.5 0 0 1 0 11Z" fill="currentColor"/><path d="M12 2v4.5M9.8 4.5L12 6.7l2.2-2.2"/>',
    dk: '<circle cx="12" cy="15.5" r="5.5" fill="currentColor"/><path d="M12 2v4.5M9.8 4.5L12 6.7l2.2-2.2"/>',
    pcs: '<path d="M4 20C5 8 10 4 20 4"/>',
    pcn: '<path d="M4 20L20 4"/>',
    pcf: '<path d="M4 20C14 20 19 16 20 4"/>',
    pcc: '<path d="M4 20C14 20 10 4 20 4"/><circle cx="14" cy="20" r="1.6"/><circle cx="10" cy="4" r="1.6"/>',
    spd: '<path d="M3 12C9 10 15 11.5 21 12C15 12.5 9 14 3 12Z" fill="currentColor"/><path d="M4 6h9M8 18h9"/>',
    tap: '<path d="M2 12Q12 5 22 12Q12 19 2 12Z" fill="currentColor" stroke="none"/>',
    mnz: '<path d="M3 12h7" stroke-width="1.5"/><path d="M14 5v14M10.5 8.5h7M10.5 15.5h7" stroke-width="0"/><path d="M12 12Q17 5 22 12Q17 19 12 12Z" stroke-width="1.5"/>',
    tw: '<path d="M6 20L15 5"/><path d="M15 5l4 2.5L10 21l-4-1"/><path d="M3 21h18"/>',
    to: '<path d="M6 19L14 4"/><circle cx="17" cy="15" r="4.5"/><path d="M17 10.5a4.5 4.5 0 0 1 0 9Z" fill="currentColor"/>',
    chk: '<path d="M15.5 4.5l4 4L10 18H6v-4z"/><path d="M4 21h16"/>',
    fa: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11l5 1.2c1.5.3 2 1.2 1.8 2.5L17 20H10l-4-5.5c-1-1.5.5-2.5 2-1"/><text x="18.5" y="8.5" font-size="8.5" font-weight="800" fill="currentColor" stroke="none" text-anchor="middle">A</text>',
    fd: '<path d="M6 14V8.5a1.5 1.5 0 0 1 3 0V13l4.5 1.2c1.5.3 2 1.2 1.8 2.5L14.5 21H8l-3.5-4.5c-1-1.5.5-2.5 1.5-1.5"/><path d="M13 8c2-5 4 1 8-4"/>',
    fm: '<path d="M6 14V8.5a1.5 1.5 0 0 1 3 0V13l4.5 1.2c1.5.3 2 1.2 1.8 2.5L14.5 21H8l-3.5-4.5c-1-1.5.5-2.5 1.5-1.5"/><path d="M17.5 2.5v8M15.5 4.5l2-2 2 2M15.5 8.5l2 2 2-2"/>',
    big: '<circle cx="7" cy="16" r="2.2" fill="currentColor"/><circle cx="15" cy="10" r="6.5"/>',
    curve: '<path d="M3 19C6 7 17 18 21 5"/><path d="M3 19L9 6.5M21 5l-6 11" stroke-dasharray="1.6 2"/><rect x="7.1" y="4.6" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="13.1" y="14.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/>',
    node: '<path d="M4 19C5 10 12 5 20 5"/><rect x="1.6" y="16.6" width="4.8" height="4.8" fill="var(--surface)" stroke-width="1.5"/><rect x="17.6" y="2.6" width="4.8" height="4.8" fill="var(--surface)" stroke-width="1.5"/><path d="M11 11l7.5 3-3.3 1.2L14 18.5z" fill="currentColor"/>',
    rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
    ell: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
    poly: '<path d="M12 3.5l8 5.9-3 9.6H7L4 9.4z"/>',
    star: '<path d="M12 3l2.7 5.8 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3.1 1.2-6.2L3 9.6l6.3-.8z"/>',
    kl: '<path d="M4 19L10 7l4 9 6-12"/>',
    kc: '<path d="M4 18C7 6 10 6 12 12s5 6 8-6"/><circle cx="4" cy="18" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="20" cy="6" r="1.6" fill="currentColor" stroke="none"/>',
    kb: '<path d="M4 18C4 8 20 16 20 6"/><path d="M4 18V7M20 6v11" stroke-width="1.2"/><circle cx="4" cy="7" r="1.5" fill="currentColor" stroke="none"/><circle cx="20" cy="17" r="1.5" fill="currentColor" stroke="none"/>',
    ks: '<path d="M4 18L8 5l8 14 4-13" stroke-dasharray="1.5 2" stroke-width="1.2"/><path d="M6 12C9 8 14 16 18 12" stroke-width="2.2"/>',
    kn: '<path d="M3 19h4C7 8 17 8 17 19h4"/><circle cx="12" cy="5.5" r="1.8"/><path d="M12 7.5v2.5" stroke-width="1.2"/>',
    kt: '<path d="M3 17C8 17 8 7 13 7h8"/><path d="M13 7v11M10.5 18h5"/>',
    pts: '<path d="M4 18L11 8l8 5" stroke-dasharray="1.6 2.2"/><rect x="2.1" y="16.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="9.1" y="6.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="17.1" y="11.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/>',
    trace: '<path d="M3 16c2-7 4 2 6-4s4 3 6-3 4 1 6-3" stroke-width="1.1" opacity=".6"/><path d="M3 18C9 8 15 14 21 8" stroke-width="2.2"/>',
    cr: '<path d="M4 20V12a8 8 0 0 1 8-8h8"/>',
    cs: '<path d="M4 20V11l7-7h9"/>',
    cc: '<path d="M4 20V12a8 8 0 0 0 8-8h8"/>',
    same: '<rect x="4" y="4" width="16" height="16" rx="5"/>',
    each: '<path d="M4 9a5 5 0 0 1 5-5h11v11l-5 5H4z"/>',
    crn: '<path d="M4 20V12a8 8 0 0 1 8-8h8"/><path d="M12 12L6.5 6.5" stroke-width="1.3"/>',
    path: '<path d="M4 18C6 8 15 16 20 6"/><rect x="1.7999999999999998" y="15.8" width="4.4" height="4.4" fill="var(--surface)" stroke-width="1.5"/><rect x="17.8" y="3.8" width="4.4" height="4.4" fill="var(--surface)" stroke-width="1.5"/>',
    pie: '<path d="M12 12V4a8 8 0 1 0 8 8z"/>',
    chord: '<path d="M12 4a8 8 0 1 0 8 8z"/>',
    arc: '<path d="M12 4a8 8 0 1 0 8 8"/>',
    sides: '<path d="M12 4l7 4v8l-7 4-7-4V8z"/><text x="12" y="14.879999999999999" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" stroke="none" >6</text>',
    inner: '<path d="M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/><circle cx="12" cy="12" r="3"/>',
    sharp: '<path d="M4 20L12 7l8 13"/><path d="M12 3l3.2 3.5L12 10 8.8 6.5z" fill="var(--surface)"/>',
    smo: '<path d="M3 20C4 10 8 7 12 7s8 3 9 13"/><path d="M6 7h13" stroke-width="1.2"/><circle cx="12" cy="7" r="3" fill="var(--surface)"/>',
    sym: '<path d="M3 20C4 10 8 7 12 7s8 3 9 13"/><path d="M3 7h18" stroke-width="1.2"/><circle cx="12" cy="7" r="3" fill="var(--surface)"/><circle cx="3" cy="7" r="1.2" fill="currentColor"/><circle cx="21" cy="7" r="1.2" fill="currentColor"/>',
    strt: '<path d="M5 18L19 6"/><rect x="3.1" y="16.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="17.1" y="4.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/>',
    crv: '<path d="M5 18C5 8 19 16 19 6"/><rect x="3.1" y="16.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="17.1" y="4.1" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/>',
    all: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="2 2.4"/><rect x="6.6" y="13.6" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="13.6" y="6.6" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="13.6" y="13.6" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/><rect x="6.6" y="6.6" width="3.8" height="3.8" fill="var(--surface)" stroke-width="1.5"/>',
    del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    brk: '<path d="M3 17c3-6 5-8 7-9M21 17c-3-6-5-8-7-9"/><path d="M10.5 3.5l3 9" stroke-dasharray="2 2"/>',
    join: '<path d="M3 17C5 11 8 9 10 9M21 17c-2-6-5-8-7-8"/><circle cx="12" cy="9" r="2.6" fill="currentColor"/>',
    close: '<path d="M9 5a8 8 0 1 0 6 0"/><path d="M9 5h6" stroke-dasharray="1.8 1.8"/>',
    sep: '<rect x="3" y="3" width="9" height="9" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/><path d="M15 9l4-4M16 5h3v3" stroke-width="1.3"/>',
    topen: '<path d="M3 17C8 5 10 18 14 12"/><path d="M18 8l3 3-5 5h-3v-3z"/>',
    al: '<path d="M4 3v18"/><rect x="7" y="5.5" width="12" height="4.5"/><rect x="7" y="14" width="7" height="4.5"/>',
    ac: '<path d="M12 3v18"/><rect x="5" y="5.5" width="14" height="4.5" fill="var(--surface)"/><rect x="8" y="14" width="8" height="4.5" fill="var(--surface)"/>',
    ar: '<path d="M20 3v18"/><rect x="5" y="5.5" width="12" height="4.5"/><rect x="10" y="14" width="7" height="4.5"/>',
    at: '<path d="M3 4h18"/><rect x="5.5" y="7" width="4.5" height="12"/><rect x="14" y="7" width="4.5" height="7"/>',
    am: '<path d="M3 12h18"/><rect x="5.5" y="5" width="4.5" height="14" fill="var(--surface)"/><rect x="14" y="8" width="4.5" height="8" fill="var(--surface)"/>',
    ab: '<path d="M3 20h18"/><rect x="5.5" y="5" width="4.5" height="12"/><rect x="14" y="10" width="4.5" height="7"/>',
    dx: '<path d="M4 4v16M20 4v16"/><rect x="9.8" y="7" width="4.4" height="10"/>',
    dy: '<path d="M4 4h16M4 20h16"/><rect x="7" y="9.8" width="10" height="4.4"/>',
    pull: '<path d="M3 19C8 19 8 8 12 8s4 11 9 11"/><path d="M12 8V2.5M10 4.5l2-2 2 2"/>',
    exact: '<path d="M3 17C8 7 15 17 21 7" stroke-width="1.6"/>',
    pbr: '<path d="M3 17C8 5 15 19 21 7" stroke-width="3.6"/>',
    son: '<rect x="5" y="5" width="14" height="14" rx="1" stroke-width="3"/>',
    soff: '<rect x="5" y="5" width="14" height="14" rx="1" stroke-dasharray="2 2.5" opacity=".6"/><path d="M4 20L20 4"/>',
    solid: '<rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor"/>',
    lin: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M7 4.5v15M10 4.5v15" stroke-width="3" stroke-linecap="butt"/><path d="M14 5v14" stroke-width="1.5"/>',
    rad: '<rect x="4" y="4" width="16" height="16" rx="2"/><circle cx="12" cy="12" r="5" opacity=".5"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
    fnone: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M5 19L19 5"/>',
    er: '<path d="M1 12H14" stroke-width="10" stroke-linecap="round" opacity=".45"/><path d="M2 12H14" stroke-width="1.6"/><circle cx="14" cy="12" r="2" fill="currentColor" stroke="none"/>',
    ef: '<path d="M1 12H14" stroke-width="10" stroke-linecap="butt" opacity=".45"/><path d="M2 12H14" stroke-width="1.6"/><circle cx="14" cy="12" r="2" fill="currentColor" stroke="none"/>',
    es: '<path d="M1 12H14" stroke-width="10" stroke-linecap="square" opacity=".45"/><path d="M2 12H14" stroke-width="1.6"/><circle cx="14" cy="12" r="2" fill="currentColor" stroke="none"/>',
    jr: '<path d="M8 22V8.5H22" stroke-width="10" stroke-linecap="butt" stroke-linejoin="round" opacity=".45"/><path d="M8 22V8.5H22" stroke-width="1.6" stroke-linejoin="round"/>',
    jm: '<path d="M8 22V8.5H22" stroke-width="10" stroke-linecap="butt" stroke-linejoin="miter" opacity=".45"/><path d="M8 22V8.5H22" stroke-width="1.6" stroke-linejoin="miter"/>',
    jb: '<path d="M8 22V8.5H22" stroke-width="10" stroke-linecap="butt" stroke-linejoin="bevel" opacity=".45"/><path d="M8 22V8.5H22" stroke-width="1.6" stroke-linejoin="bevel"/>',
    d0: '<path d="M2 12H22" stroke-width="2.6"/>',
    d1: '<path d="M2 12H22" stroke-width="2.6" stroke-dasharray="5 3.5" stroke-linecap="butt"/>',
    d2: '<path d="M3 12H22" stroke-width="3" stroke-dasharray=".1 4.5"/>',
    d3: '<path d="M2 12H22" stroke-width="2.6" stroke-dasharray="6 3 1.5 3" stroke-linecap="butt"/>',
    w0: '<path d="M2 9H22V15H2Z" fill="currentColor" stroke="none"/>',
    w1: '<path d="M2 12Q12 4 22 12Q12 20 2 12Z" fill="currentColor" stroke="none"/>',
    w2: '<path d="M2 12L22 7V17Z" fill="currentColor" stroke="none"/>',
    w3: '<path d="M22 12L2 7V17Z" fill="currentColor" stroke="none"/>',
    w4: '<path d="M2 10.5Q12 3 22 10.5V13.5Q12 21 2 13.5Z" fill="currentColor" stroke="none"/>',
    w5: '<path d="M2 6Q12 14 22 6V18Q12 10 2 18Z" fill="currentColor" stroke="none"/>',
    wid: '<path d="M3 6H21" stroke-width="1.2"/><path d="M3 11H21" stroke-width="2.6"/><path d="M3 17.5H21" stroke-width="5"/>',
    ratio: '<path d="M9 8V6a3 3 0 0 1 6 0v2M9 16v2a3 3 0 0 0 6 0v-2M12 9v6"/>',
    snap: '<path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z"/><path d="M6 8h4M14 8h4"/>',
    sn: '<path d="M4 18L12 7l8 11"/><rect x="9.4" y="4.4" width="5.2" height="5.2" fill="var(--surface)" stroke-width="1.5"/>',
    se: '<rect x="5" y="5" width="14" height="14" opacity=".45"/><path d="M5 5v14" stroke-width="3"/>',
    sc: '<rect x="4" y="4" width="16" height="16" opacity=".45"/><path d="M12 8v8M8 12h8" stroke-width="2.2"/>',
    sg: '<path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>',
    sgd: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M8.5 11.5l2 2M12 8l2 2"/>',
    svgin: '<text x="12" y="14.879999999999999" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" stroke="none" >SVG</text><path d="M4 18h16M12 2v4M10 4.5L12 6.5l2-2"/>',
    svgout: '<text x="12" y="14.879999999999999" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" stroke="none" >SVG</text><path d="M4 18h16M12 6.5V2.5M10 4l2-2 2 2"/>',
    bold: '<text x="12" y="17.4" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor" stroke="none" >B</text>',
    ital: '<text x="12" y="17.5" text-anchor="middle" font-size="16" font-style="italic" fill="currentColor" stroke="none" font-family="Georgia,serif">I</text>',
    und: '<text x="12" y="17.04" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor" stroke="none" >U</text><path d="M7 21h10"/>',
    strike: '<text x="12" y="17.4" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor" stroke="none" >S</text><path d="M5 12h14"/>',
    sup: '<text x="9" y="18" text-anchor="middle" font-size="14" font-weight="600" fill="currentColor" stroke="none">x</text><text x="17" y="10" text-anchor="middle" font-size="9" font-weight="700" fill="currentColor" stroke="none">2</text>',
    sub: '<text x="9" y="15" text-anchor="middle" font-size="14" font-weight="600" fill="currentColor" stroke="none">x</text><text x="17" y="20" text-anchor="middle" font-size="9" font-weight="700" fill="currentColor" stroke="none">2</text>',
    tcol: '<text x="12" y="17.04" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor" stroke="none" dy="-2">A</text><path d="M5 20.5h14" stroke="#c0392b" stroke-width="3.5"/>',
    thl: '<rect x="3" y="5" width="18" height="14" rx="3" fill="#fde68a" stroke="none"/><text x="12" y="16.5" text-anchor="middle" font-size="12.5" font-weight="700" fill="#222" stroke="none">A</text>',
    bul: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1.6" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.6" fill="currentColor" stroke="none"/>',
    task: '<rect x="3" y="4" width="6.5" height="6.5" rx="1.5"/><path d="M4.8 7.2l1.2 1.2 2-2.4M13 7.2h8"/><rect x="3" y="14" width="6.5" height="6.5" rx="1.5"/><path d="M13 17.2h8"/>',
    num: '<path d="M10 6h10M10 12h10M10 18h10"/><text x="4.5" y="8.5" text-anchor="middle" font-size="7" font-weight="800" fill="currentColor" stroke="none">1</text><text x="4.5" y="14.5" text-anchor="middle" font-size="7" font-weight="800" fill="currentColor" stroke="none">2</text><text x="4.5" y="20.5" text-anchor="middle" font-size="7" font-weight="800" fill="currentColor" stroke="none">3</text>',
    outd: '<path d="M11 6h10M11 12h10M11 18h10M7 9l-3.5 3L7 15"/>',
    ind: '<path d="M11 6h10M11 12h10M11 18h10M3.5 9L7 12l-3.5 3"/>',
    link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
    img: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
    clr: '<text x="12" y="17.04" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor" stroke="none" dx="-3">T</text><path d="M15 14l6 6M21 14l-6 6"/>',
    coll: '<rect x="3" y="3" width="8" height="6" rx="1.5" stroke-dasharray="2 1.8"/><rect x="3" y="14" width="8" height="6" rx="1.5" stroke-dasharray="2 1.8"/><path d="M13 12h4"/><path d="M19 8.5v7M15.5 12h7"/>',
    ls1: '<text x="11.2" y="14" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="-1.6" fill="currentColor" stroke="none">AV</text><path d="M9.44 19h5.119999999999999" stroke-width="1.3"/>',
    ls2: '<text x="12" y="14" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="0" fill="currentColor" stroke="none">AV</text><path d="M8 19h8" stroke-width="1.3"/>',
    ls3: '<text x="13.1" y="14" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="2.2" fill="currentColor" stroke="none">AV</text><path d="M6.02 19h11.96" stroke-width="1.3"/>',
    ls4: '<text x="14.3" y="14" text-anchor="middle" font-size="10" font-weight="700" letter-spacing="4.6" fill="currentColor" stroke="none">AV</text><path d="M3.8600000000000003 19h16.28" stroke-width="1.3"/>',
    body: '<path d="M4 6h16M4 10h16M4 14h16M4 18h9"/>',
    h1: '<text x="12" y="16.32" text-anchor="middle" font-size="12" font-weight="700" fill="currentColor" stroke="none" >H1</text>',
    h2: '<text x="12" y="15.96" text-anchor="middle" font-size="11" font-weight="700" fill="currentColor" stroke="none" >H2</text>',
    h3: '<text x="12" y="15.42" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" stroke="none" >H3</text>',
    h4: '<text x="12" y="15.42" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" stroke="none" >H4</text>',
    h5: '<text x="12" y="15.42" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" stroke="none" >H5</text>',
    h6: '<text x="12" y="15.42" text-anchor="middle" font-size="9.5" font-weight="700" fill="currentColor" stroke="none" >H6</text>',
    quote: '<path d="M5 5v14" stroke-width="3"/><path d="M10 8h10M10 12h10M10 16h6"/>',
    code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
    table: '<rect x="3" y="4.5" width="18" height="15" rx="1.5"/><path d="M3 9.5h18M3 14.5h18M9 4.5v15M15 4.5v15"/>',
    tl: '<path d="M4 6H20M4 10H14M4 14H20M4 18H12"/>',
    tc: '<path d="M4 6H20M7 10H17M4 14H20M8 18H16"/>',
    tr: '<path d="M4 6H20M10 10H20M4 14H20M12 18H20"/>',
    tj: '<path d="M4 6H20M4 10H20M4 14H20M4 18H20"/>',
    ln1: '<path d="M9 9.6h12M9 12h12M9 14.4h12" stroke-width="1.7"/><path d="M4 9.6v4.8M2.5 11.1L4 9.6l1.5 1.5M2.5 12.9L4 14.4l1.5-1.5" stroke-width="1.2"/>',
    ln2: '<path d="M9 8.4h12M9 12h12M9 15.6h12" stroke-width="1.7"/><path d="M4 8.4v7.2M2.5 9.9L4 8.4l1.5 1.5M2.5 14.1L4 15.6l1.5-1.5" stroke-width="1.2"/>',
    ln3: '<path d="M9 7h12M9 12h12M9 17h12" stroke-width="1.7"/><path d="M4 7v10M2.5 8.5L4 7l1.5 1.5M2.5 15.5L4 17l1.5-1.5" stroke-width="1.2"/>',
    ln4: '<path d="M9 5.4h12M9 12h12M9 18.6h12" stroke-width="1.7"/><path d="M4 5.4v13.2M2.5 6.9L4 5.4l1.5 1.5M2.5 17.1L4 18.6l1.5-1.5" stroke-width="1.2"/>',
    ps1: '<path d="M4 9h16M4 6h16M4 12.5h16M4 15.5h10" stroke-width="1.7"/>',
    ps2: '<path d="M4 8.3h16M4 5.3h16M4 13.2h16M4 16.2h10" stroke-width="1.7"/><path d="M21.5 9v3.4" stroke="var(--accent)" stroke-width="1.6"/>',
    ps3: '<path d="M4 7.6h16M4 4.6h16M4 13.9h16M4 16.9h10" stroke-width="1.7"/><path d="M21.5 8.299999999999999v4.8" stroke="var(--accent)" stroke-width="1.6"/>',
    ps4: '<path d="M4 6.8h16M4 3.8h16M4 14.7h16M4 17.7h10" stroke-width="1.7"/><path d="M21.5 7.499999999999999v6.4" stroke="var(--accent)" stroke-width="1.6"/>',
    vcard: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M6 8h8M6 12h5"/><path d="M18 14v7M14.5 17.5h7" stroke-width="2.2"/>',
    vspot: '<path d="M12 21c-4-5-6-7.5-6-11a6 6 0 0 1 12 0c0 3.5-2 6-6 11z"/><rect x="10.5" y="6.5" width="3" height="5" rx="1.5" fill="currentColor"/>',
    vaud: '<path d="M3 12h1.5M7 8v8M10.5 4.5v15M14 8.5v7M17.5 6.5v11M21 11v2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
    clip: '<path d="M9 18V5l10-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    tnew: '<path d="M3 12h1M6 8.5v7M9 10v4"/><rect x="13" y="3.5" width="8" height="7" rx="1.5"/><rect x="13" y="13.5" width="8" height="7" rx="1.5"/>',
    ttap: '<path d="M3 12h1M6 8.5v7M9 10v4"/><rect x="13" y="6" width="8" height="12" rx="1.5" fill="var(--accent-soft)"/>',
    ep: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
    ewipe: '<path d="M3 17C8 5 14 19 21 7" stroke-dasharray=".1 3.6" stroke-width="2.4"/>',
    slice: '<path d="M3 17C5 12 7 11 9 11.5M15 12.5C18 13 19.5 10 21 7" stroke-width="2.2"/><path d="M10 17l4-10" stroke-width="1.3" stroke-dasharray="2 2"/>',
    ersz: '<circle cx="12" cy="12" r="8" stroke-dasharray="2.4 2.4"/><circle cx="12" cy="12" r="3"/>',
    lloop: '<path d="M4 11c0-4 4-6.5 8.5-6.5S21 7 21 11s-4 6.5-8.5 6.5S4 15 4 11z" stroke-dasharray="2.2 2.2"/><path d="M8 17c-2 1-1 4-3.5 4"/>',
    ltap: '<path d="M9 13V6.5a1.5 1.5 0 0 1 3 0V12l4.5 1.2c1.5.3 2 1.2 1.8 2.5L17.5 20H11l-3.5-4.5c-1-1.5.5-2.5 1.5-1.5"/><path d="M6 5.5C6.5 3.5 8.5 2.5 10.5 2.5s4 1 4.5 3" stroke-width="1.3"/>',
    lwords: '<ellipse cx="12" cy="12" rx="10" ry="8.2" stroke-dasharray="3 2.500"/><path d="M10.800 10.200v5M10.800 12.700a2.300 2.300 0 1 1-4.600 0a2.300 2.300 0 0 1 4.600 0M13.400 7.700v7.500M18 12.700a2.300 2.300 0 1 1-4.600 0a2.300 2.300 0 0 1 4.600 0" stroke-width="1.7"/>',
    lboth: '<path d="M3 8.5C3 5 6.5 3 11 3s8 2 8 5.5" stroke-dasharray="2.2 2.2"/><g transform="translate(1.5 3.5) scale(.9)"><path d="M9 13V6.5a1.5 1.5 0 0 1 3 0V12l4.5 1.2c1.5.3 2 1.2 1.8 2.5L17.5 20H11l-3.5-4.5c-1-1.5.5-2.5 1.5-1.5"/></g>',
    scall: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5"/>',
    sclay: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z" fill="currentColor"/><path d="M3.5 13L12 17.5l8.5-4.5" opacity=".4"/>',
    scgrp: '<path d="M3 7h6l2 2h10v10H3z"/><path d="M7 13h10M7 16h6" stroke-width="1.4"/>',
    part: '<path d="M4 11c0-4 4-6.5 8.5-6.5S21 7 21 11s-4 6.5-8.5 6.5S4 15 4 11z" stroke-dasharray="2.2 2.2"/><rect x="15" y="11" width="8" height="8" fill="currentColor" stroke="none"/>',
    most: '<path d="M4 11c0-4 4-6.5 8.5-6.5S21 7 21 11s-4 6.5-8.5 6.5S4 15 4 11z" stroke-dasharray="2.2 2.2"/><rect x="12" y="8.5" width="8.5" height="8.5" fill="currentColor" stroke="none"/>',
    full: '<path d="M4 11c0-4 4-6.5 8.5-6.5S21 7 21 11s-4 6.5-8.5 6.5S4 15 4 11z" stroke-dasharray="2.2 2.2"/><rect x="8.5" y="7" width="8" height="8" fill="currentColor" stroke="none"/>',
    onew: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2.6 2.6"/>',
    oadd: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2.6 2.6"/><path d="M12 8.5v7M8.5 12h7" stroke-width="2.2"/>',
    osub: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2.6 2.6"/><path d="M8.5 12h7" stroke-width="2.2"/>',
    nud: '<path d="M3 15c3-6 6 2 9-3s5-6 9-2"/><circle cx="12" cy="12" r="5.5" stroke-dasharray="2 2"/>',
    nsm: '<path d="M2 15l3-5 3 5 3-5" stroke-width="1.4" opacity=".55"/><path d="M12 12C15 5 18 19 22 11" stroke-width="2.2"/>',
    nwd: '<path d="M3 12C8 11 12 6 21 5V19C12 18 8 13 3 12Z"/>',
    thick: '<path d="M3 14H21" stroke-width="5"/><path d="M12 2.5v6M9 5.5h6" stroke-width="1.6"/>',
    thin: '<path d="M3 14H21" stroke-width="1.6"/><path d="M9 5.5h6" stroke-width="1.6"/>',
    reach: '<path d="M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
    stren: '<path d="M4 19h16"/><path d="M6 19v-4M10 19v-7M14 19V9M18 19V5" stroke-width="2.6"/>',
    wall: '<circle cx="12" cy="12" r="8" stroke-dasharray="2.4 2.4"/><path d="M6 10h12M6 14h12"/>',
    wfirst: '<circle cx="12" cy="12" r="8" stroke-dasharray="2.4 2.4"/><path d="M6 10h12" stroke-width="2.6"/><path d="M6 14.5h12" stroke-width="1.2" opacity=".5"/>',
    wsel: '<rect x="3.5" y="5" width="17" height="14" stroke-dasharray="2.4 2.4"/><path d="M6 14c3-6 5 2 8-2s3-2 4-2" stroke-width="2.2"/>',
    fshape: '<path d="M5 16C3 9 9 4 14 5s7 6 4 11-11 5-13 0z" fill="currentColor" fill-opacity=".3"/>',
    ftap: '<path d="M4 12l8-8 7 7-8 8z"/><path d="M4 12h14M20 15c1.5 2 1.5 4 0 4s-1.5-2 0-4z"/>',
    patadd: '<rect x="3" y="8" width="12" height="12" rx="1.5"/><circle cx="7" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="11" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="7" cy="16" r="1.3" fill="currentColor" stroke="none"/><circle cx="11" cy="16" r="1.3" fill="currentColor" stroke="none"/><path d="M19 3v7M15.5 6.5h7"/>',
    patsz: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="3.2" fill="currentColor" stroke="none"/>',
    patsp: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="7.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="16.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><path d="M10.5 12h3" stroke-width="1.2"/>',
    ruler: '<rect x="2.5" y="8" width="19" height="8" rx="1"/><path d="M6.5 8v3.5M10 8v2.5M13.5 8v3.5M17 8v2.5"/>',
    sq45: '<path d="M4 20V5l15 15z"/><path d="M7.5 16.5v-4l4 4z" stroke-width="1.3"/>',
    sq30: '<path d="M6 20V3l11 17z"/><path d="M8.5 17.5V12l3.5 5.5z" stroke-width="1.3"/>',
    prot: '<path d="M3 17a9 9 0 0 1 18 0z"/><path d="M12 17V8M12 17L6 10.5M12 17l6-6.5" stroke-width="1.3"/>',
    p1: '<path d="M3 9h18" stroke-width="1.3"/><path d="M12 9L4 20M12 9l8 11M12 9v11"/><circle cx="12" cy="9" r="2" fill="currentColor" stroke="none"/>',
    p2: '<path d="M2 8h20" stroke-width="1.3"/><path d="M3 8l9 12L21 8M3 8l9 6 9-6"/><circle cx="3" cy="8" r="1.8" fill="currentColor" stroke="none"/><circle cx="21" cy="8" r="1.8" fill="currentColor" stroke="none"/>',
    p3: '<path d="M4 6l8 4 8-4M4 6l8 15 8-15M12 10v11"/><circle cx="4" cy="6" r="1.7" fill="currentColor" stroke="none"/><circle cx="20" cy="6" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="21" r="1.7" fill="currentColor" stroke="none"/>',
    iso: '<path d="M12 3l8 4.6v9L12 21l-8-4.4v-9zM4 7.6l8 4.6 8-4.6M12 12.2V21"/>',
    ortho: '<path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>',
    gsnap: '<path d="M4 20L18 4" stroke-dasharray="2 2.4"/><path d="M8 21C11 17 14 13 21 7" stroke-width="2.2"/>',
    clear: '<path d="M5 5l14 14M19 5L5 19"/>',
    abmid: '<rect x="3" y="3" width="13" height="18" rx="1"/><rect x="9" y="8" width="11" height="8" fill="currentColor" fill-opacity=".35"/><circle cx="14.5" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    abfull: '<rect x="3" y="3" width="18" height="18" rx="1"/><rect x="7" y="8" width="10" height="8" fill="currentColor" fill-opacity=".35"/>',
    sticky: '<path d="M4 4h16v11l-5 5H4z"/><path d="M20 15h-5v5"/>',
    card: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M6.5 10h11M6.5 13.5h7"/>',
    sheet: '<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 11.5h6M9 15h4"/>',
    kraft: '<rect x="3.5" y="4" width="17" height="16" rx="1"/><path d="M3.5 8h17M3.5 12h17M3.5 16h17" stroke-width="1" stroke-dasharray="1.5 1.5"/>',
    pplain: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    ar1: '<path d="M3 12h17M14 6l6 6-6 6"/>',
    ar2: '<path d="M4 12h16M15 7l5 5-5 5M9 7l-5 5 5 5"/>',
    ar0: '<path d="M3 12h18"/>',
    lcv: '<path d="M4 18C14 18 10 6 20 6"/><circle cx="4" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="20" cy="6" r="2" fill="currentColor" stroke="none"/>',
    lst: '<path d="M4 18L20 6"/><circle cx="4" cy="18" r="2" fill="currentColor" stroke="none"/><circle cx="20" cy="6" r="2" fill="currentColor" stroke="none"/>',
    edit: '<path d="M15.5 4.5l4 4L8 20H4v-4z"/>',
    gang: '<path d="M4 19h15M4 19L16 6"/><path d="M11 19a7 7 0 0 0-2-5" stroke-width="1.4"/>',
    swap: '<path d="M4 8h15l-3-3M20 16H5l3 3"/>',
    gmid: '<rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M12 4v16" stroke-width="2.2"/>',
    gfade: '<rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M5 7.5v9M8 7.5v9" stroke-width="3" stroke-linecap="butt"/><path d="M12.5 7.5v9" stroke-dasharray="1.5 1.5"/>',
    dl: '<path d="M2 14H10M15 14h7" stroke-width="3" stroke-linecap="butt"/><path d="M2 8h8" stroke-width="1.3"/>',
    dg: '<path d="M2 14H8M16 14h6" stroke-width="3" stroke-linecap="butt"/><path d="M9 8h6" stroke-width="1.3"/>',
    wp0: '<path d="M3 4v16" stroke-width="3"/><path d="M6 9l15 2v2L6 15z" opacity=".45"/>',
    wp1: '<path d="M12 4v16" stroke-width="3"/><path d="M3 11.5l6-2.5v6l-6-2.5zM21 11.5L15 9v6l6-2.5z" opacity=".45"/>',
    wp2: '<path d="M21 4v16" stroke-width="3"/><path d="M18 9L3 11v2l15 2z" opacity=".45"/>',
    tsz: '<path d="M3 19L8.5 6 14 19M5 15h7"/><path d="M19 8v11M16.5 10.5L19 8l2.5 2.5M16.5 16.5L19 19l2.5-2.5" stroke-width="1.5"/>',
    wrk: '<path d="M9 18V5l10-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
    ewh: '<circle cx="12" cy="12" r="8"/>',
    mir: '<path d="M12 3v18" stroke-dasharray="2.5 2.5"/><path d="M8.500 6C3 8 4 16 8.500 18M15.500 6C21 8 20 16 15.500 18"/>',
    grul: '<path d="M3 21V3h18" stroke-width="2"/><path d="M7.500 3v3.500M12 3v5M16.500 3v3.500M3 7.500h3.500M3 12h5M3 16.500h3.500"/>',
    glx: '<path d="M12 2v20" stroke-width="2.300"/><path d="M4.500 12h4M15.500 12h4M6.500 10l-2 2 2 2M17.500 10l2 2-2 2"/>',
    gly: '<path d="M2 12h20" stroke-width="2.300"/><path d="M12 4.500v4M12 15.500v4M10 6.500l2-2 2 2M10 17.500l2 2 2-2"/>',
    abturn: '<rect x="3" y="10" width="10" height="11" rx="1.500"/><path d="M11 4h5a4 4 0 0 1 4 4v5M17.500 10.500l2.500 2.500 2.500-2.500"/>',
    shd0: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M3 21L21 3"/>',
    shd1: '<rect x="8" y="8" width="13" height="13" rx="2.500" fill="currentColor" opacity=".4" stroke="none"/><rect x="3.500" y="3.500" width="12.500" height="12.500" rx="2" fill="var(--surface)"/>',
    fxe: '<circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="6.500" opacity=".5"/><circle cx="12" cy="12" r="9.500" opacity=".22"/>',
    sdf: '<path d="M5 5l11 11M16 9.500V16H9.500"/><circle cx="5" cy="5" r="1.600" fill="currentColor"/>',
    mir4: '<path d="M12 2.500v19M2.500 12h19" stroke-dasharray="2.5 2.5"/><path d="M9 5C6 5 5 6 5 9M15 5c3 0 4 1 4 4M9 19c-3 0-4-1-4-4M15 19c3 0 4-1 4-4"/>',
    rdn: '<rect x="3.500" y="3.500" width="17" height="17" rx="1.500" stroke-dasharray="2.5 2.5"/><circle cx="12" cy="12" r="8.500"/>',
    // (3.94) moving and turning: the catch, where the degrees show, which distances
    mcl: '<path d="M12 3v18" stroke-dasharray="2.4 2.4"/><rect x="14" y="8" width="7" height="8" rx="1.5"/><path d="M10 12H4M6.500 9.500L4 12l2.500 2.500" stroke-width="1.5"/>',
    mcs: '<path d="M12 3v18" stroke-width="2.6"/><rect x="12" y="7" width="9" height="10" rx="1.5"/><path d="M9.500 9.500H4M9.500 14.500H4" stroke-width="1.5"/>',
    mco: '<path d="M8 3v18" stroke-dasharray="2.4 2.4"/><rect x="13" y="8" width="7" height="8" rx="1.5"/><path d="M4 4l16 16" stroke-width="2.2"/>',
    mnf: '<path d="M4 20L18 9M4 20h15"/><path d="M12 20a8 8 0 0 0-1.700-5"/><circle cx="19" cy="6" r="2.300" fill="currentColor"/>',
    mnm: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2.6 2.6"/><circle cx="11" cy="13" r="2.300"/><circle cx="15" cy="9.500" r="1.200"/>',
    mde: '<rect x="3" y="3" width="18" height="18" rx="1.5"/><rect x="9.500" y="9.500" width="5" height="5" fill="currentColor"/><path d="M3 12h4M17 12h4M12 3v4M12 17v4"/>',
    mdn: '<rect x="3" y="7" width="6" height="10" rx="1.5"/><rect x="16" y="7" width="5" height="10" rx="1.5" fill="currentColor"/><path d="M10 12h5" stroke-width="2.2"/>',
    mdo: '<path d="M4 12h16M4 8v8M20 8v8"/><path d="M6 4l12 16" stroke-width="2.2"/>',
    fmid: '<circle cx="12" cy="12" r="8.500" stroke-dasharray="2.5 2.5"/><path d="M12 9v6M9 12h6"/><path d="M15 9l4.500-4.500M19.500 8V4.500H16"/>'
  };
  // A shelf: [name, columns at first, [[group, 'key key…']…], what to say when nothing on it applies]. shKey() gives a control's key; `x:*` = every one of that kind.
  var SHNODES = 'va:type=c va:type=s va:type=y va:straight va:curved va:del';
  var SHELF = {
    hand: [['Hand', 1, []]], select: [['Move', 1, []]],
    pen: [['Pen', 1, [['', 'brush:pen brush:pencil brush:marker brush:brush brush:highlighter'], ['', '@pen ~pen.s mir:on']]],
      ['My pens', 3, [['', 'rp:* rpsave']]],
      ['Line', 2, [['', '~pen.o ~pen.st ~pen.stab ~pen.avg'], ['', 'snap big'], ['My tips & lines', 'cs:* editdef:* newdef:tip newdef:line ~tipsp tipspp tipspt']]],
      ['Pressure', 4, [['With pressure', '~pen.th ~pen.po ~pen.dk'], ['Curve', 'pc:soft pc:normal pc:firm pc:custom graph']]],
      ['Speed, tilt, finger', 3, [['Speed and ends', '~pen.spd ~pen.tap ~pen.mnz'], ['Tilt', '~pen.tw ~pen.to act:pencheck'], ['Finger', 'finger:auto finger:draw finger:scroll']]]],
    vector: [['Vector', 1, [['', 'vector.m=curve vector.m=node vector.m=rect vector.m=ell vector.m=poly vector.m=star'], ['', 'vt:rd vt:mid mir:on'], ['', '@v.c @v.fc ~sw']]],
      ['Kind and shape', 3, [['Curve: kind', 'vector.k=line vector.k=catmull vector.k=bezier vector.k=bspline vector.k=nurbs vector.k=tspline'], ['New curves', 'vector.how=points vector.how=trace'],
        ['Shape', 'vk:ek=whole vk:ek=pie vk:ek=chord vk:ek=arc #a0 #a1'], ['Points', '#n ~n ~ir'], ['Corners', 'vk:ck=r vk:ck=s vk:ck=c vk:rcm=one vk:rcm=each #rc ~rc #rc0 #rc1 #rc2 #rc3'], ['', 'vk:unshape=1']], 'Tap a shape or a curve: its settings show here.'],
      ['Nodes', 3, [['Nodes picked', SHNODES], ['This path', 'va:all va:break va:join va:close va:separate va:topen'],
        ['Line up', 'va:nalign=l va:nalign=cx va:nalign=r va:nalign=t va:nalign=cy va:nalign=b va:nalign=dx va:nalign=dy'], ['', '~cw']], 'Choose Nodes and tap a curve or path: what you can do with its nodes shows here.'],
      ['Stroke and fill', 4, [['Look', 'vk:look=exact vk:look=brush'], ['Stroke', 'vk:st=1 vk:st=0'], ['Stroke paint', 'vk:sgk=s vk:sgk=l vk:sgk=r @v.sg0 @v.sgm @v.sg1 ~sga vk:sgx=1 vk:sgmt=1 vk:sge=1'], ['', '~o #sw'],
        ['Ends', 'vk:cp=r vk:cp=b vk:cp=s'], ['Corners', 'vk:j=r vk:j=m vk:j=b'], ['Dashes', 'vk:da=none vk:da=dash vk:da=dot vk:da=dashdot ~dl ~dg'],
        ['Width along', 'vk:pp=none vk:pp=taper vk:pp=start vk:pp=end vk:pp=swell vk:pp=pinch ~p0 ~p1 ~p2'], ['Fill', 'vk:fgk=none vk:fgk=s vk:fgk=l vk:fgk=r @v.fg0 @v.fgm @v.fg1 ~fga vk:fgx=1 vk:fgmt=1 vk:fge=1 ~fo'], ['My gradients', 'gr:* gradd']]],
      ['Place, snap, SVG', 3, [['Size and place', '#x #y vk:xl=1 #w #h #a'], ['Snapping', 'vsnap:on vsnap:n vsnap:e vsnap:c vsnap:g vsnap:gd'], ['SVG', 'svgin svgout']]]],
    curve: [['Curve', 1, [['', 'curve.k=line curve.k=catmull curve.k=bezier curve.k=bspline curve.k=nurbs curve.k=tspline'], ['', 'curve.how=points curve.how=trace']]],
      ['This curve', 3, [['', 'cact:del cact:break cact:join cact:close cact:topen ~cw']], 'Tap a curve: what you can do with it shows here.']],
    type: [['Text', 1, [['', 'tf:font tf:size'], ['', 'tf:bold tf:italic tf:underline tf:color tf:highlight'], ['', 'tf:bullet tf:task']]],
      ['Headings, layout', 4, [['Style and table', 'tf:para tf:h1 tf:h2 tf:h3 tf:h4 tf:h5 tf:h6 tf:quote tf:code tf:table'], ['Align', 'tf:left tf:center tf:right tf:justify']]],
      ['Lists and spacing', 4, [['Lists', 'tf:ordered tf:outdent tf:indent'], ['Line spacing', 'tls:*'], ['Between paragraphs', 'tps:*']]],
      ['Letters and insert', 4, [['Letters', 'tf:strike tf:sup tf:sub tf:clear'], ['Letter spacing', 'ttk:*'], ['Insert', 'tf:link tf:image tf:collect']]]],
    text: [['Text art', 1, [['', 'tfont:*'], ['', '@text ~text.fs ~text.o']]]],
    paper: [['Paper', 1, [['', 'pnew:*'], ['', 'pcol:* pcadd pcpal']]], ['This one', 3, [['Turn it into', 'pset:*']], 'Tap a paper: here you can turn it into another kind.']],
    link: [['Connect', 1, [['', 'lnke:> lnke:<> lnke:'], ['', 'lnkk:curve lnkk:line']]], ['Paper', 4, [['Add', 'pnew:*'], ['This one', 'pset:*'], ['Sticky', 'pcol:* pcadd pcpal']]]],
    erase: [['Erase', 1, [['', 'erase.m=stroke erase.m=slice'], ['', '~erase.s']]]],
    lasso: [['Select', 1, [['', 'lasso.how=loop lasso.how=tap lasso.how=both lasso.wd'], ['', 'lasso.op=new lasso.op=add lasso.op=sub'], ['', 'vsnap:on']]],
      ['What it picks', 3, [['From', 'lasso.sc=all lasso.sc=layer lasso.sc=group'], ['Picks what is', 'lasso.m=part lasso.m=most lasso.m=full'], ['Snaps to', 'vsnap:n vsnap:e vsnap:c vsnap:g vsnap:gd']]],
      ['Move and turn', 3, [['Catch', 'lasso.mc=light lasso.mc=strong lasso.mc=off'], ['Degrees', 'lasso.mn=finger lasso.mn=mid'], ['Distances', 'lasso.md=edges lasso.md=near lasso.md=off']]]],
    nudge: [['Nudge / Smooth', 1, [['', 'nudge.m=nudge nudge.m=smooth nudge.m=width'], ['', '~nudge.r ~nudge.k']]],
      ['Width, works on', 4, [['Width', 'nudge.w=thick nudge.w=thin nudge.w=taper nudge.w=start nudge.w=end nudge.w=swell nudge.w=pinch nudge.w=even'], ['Works on', 'nudge.sc=all nudge.sc=first nudge.sc=sel']]]],
    fill: [['Fill', 1, [['', 'fill.m=lasso fill.m=tap'], ['', '@fill ~fill.o ~fill.sm']]], ['Pattern', 3, [['', 'pt:* editdef:* newdef:pat ~fill.ps ~fill.pd']]]],
    guide: [['Guides', 1, [['', 'guide:ruler guide:sq45 guide:sq30 guide:prot'], ['', 'mir:on mir:4'], ['', 'grul gl:x gl:y'], ['', 'gsnap gclear']]], ['Perspective and grids', 3, [['', 'guide:p1 guide:p2 guide:p3 guide:iso guide:ortho']]]],
    artboard: [['Artboard', 1, [['', 'abm:mid abm:full']]], ['Size and background', 6, [['Ready sizes', 'abs:*'], ['Exact', '#ab.w #ab.h abturn'], ['What is on it', 'abgrow:0 abgrow:1'], ['Background', 'abbg:* @ab']]], ['On this page', 3, [['', 'abgo:*']], 'No artboards on this page yet.']],
    pick: [['Picked', 5, [['', 'pkways @p.c @p.f act:dup act:lkdup act:space act:lookcopy act:lookpaste act:del act:group act:ungroup act:mkcard act:editpath act:editcurve act:editpart act:pall act:pout act:pdel']]],
      ['Colour and line', 6, [['', '~p.op ~p.lw ~p.cop'], ['Pattern', 'spt:* act:newpat ~p.ps ~p.pr ~p.pd'], ['Look', 'vk:look=exact vk:look=brush'], ['Stroke', 'vk:st=1 vk:st=0 @v.c'], ['Stroke paint', 'vk:sgk=s vk:sgk=l vk:sgk=r @v.sg0 @v.sgm @v.sg1 ~sga vk:sgx=1 vk:sgmt=1 vk:sge=1'], ['', '~sw #sw ~o'],
        ['Fill', 'vk:fgk=none vk:fgk=s vk:fgk=l vk:fgk=r @v.fc @v.fg0 @v.fgm @v.fg1 ~fga vk:fgx=1 vk:fgmt=1 vk:fge=1 ~fo'], ['My gradients', 'gr:* gradd'], ['', '~fxe'], ['Shadow', 'vk:sd=0 vk:sd=1 @v.sdc ~sdo ~sdb ~sdf ~sda'], ['Ends', 'vk:cp=r vk:cp=b vk:cp=s'], ['Corners', 'vk:j=r vk:j=m vk:j=b'], ['Dashes', 'vk:da=none vk:da=dash vk:da=dot vk:da=dashdot ~dl ~dg'],
        ['Width along', 'vk:pp=none vk:pp=taper vk:pp=start vk:pp=end vk:pp=swell vk:pp=pinch ~p0 ~p1 ~p2']], 'Pick a line, a fill or a picture: its colour and line settings show here.'],
      ['Place and size', 8, [['Order', 'arr:front arr:fwd arr:bwd arr:back'], ['Flip, turn', 'act:fliph act:flipv act:rot-90 act:rot90'], ['Align and spread', 'arr:l arr:cx arr:r arr:t arr:cy arr:b arr:dx arr:dy'], ['Align to', 'act:alto-sel act:alto-ab'], ['', 'act:warp act:zoom act:straight act:crop'], ['Exact', '#x #y #w #h vk:xl=1 #a']]],
      ['Shapes and paths', 8, [['Combine shapes', 'act:bas-path act:bas-live bop:union bop:subtract bop:intersect bop:exclude'], ['This shape', 'act:bakeshape act:bakefill act:pedit act:release'], ['Its parts', 'pp:* act:pfwd act:pbwd'],
        ['Mask', 'act:mask mkp:* act:mk-show act:mk-shape act:mk-rel act:mk-out act:mk-all'],
        ['Shape', 'vk:ek=whole vk:ek=pie vk:ek=chord vk:ek=arc #a0 #a1 #n ~n ~ir'], ['Corners', 'vk:ck=r vk:ck=s vk:ck=c vk:rcm=one vk:rcm=each #rc ~rc #rc0 #rc1 #rc2 #rc3 vk:unshape=1'],
        ['Paths', 'act:tocurve act:topen act:topath act:separate'], ['Offset, outline', '#p.off ~p.offr act:offj-r act:offj-m act:offj-b act:offmake act:outlinestroke'],
        ['Text on a path', 'act:tp-make ~p.tpo ~p.tplf act:tp-sd act:tp-sh act:tp-rel'], ['Text and pictures', 'act:outline act:totext act:tobox act:toart act:imgout']], 'Nothing here for what is picked.'],
      ['Keep and send', 6, [['Cards', 'act:copytext act:cmb-keep act:cmb-move'], ['Lock', 'lk:*'], ['Move to layer', 'tol:*'], ['Send', 'act:nn-copy act:nn-move act:copylink act:svgout act:replace'], ['Link shows as', 'wm:*']]]],
    voice: [['Voice', 1, [['', 'vq:card vq:tap vq:audio'], ['', '@eng vq:set']]]],
    transcribe: [['Transcribe', 1, [['', 'tq:clip=*'], ['', 'tq:into=new tq:into=card'], ['', '@teng']]], ['Engine', 2, [['Write it with', 'tq:eng=gemini tq:eng=groq tq:eng=sarvam tq:eng=chrome']]]]
  };
  var SHICON = { 'brush:highlighter': 'hi', '~pen.o': 'opac', '~pen.st': 'smooth', '~pen.stab': 'stab', '~pen.avg': 'avg', 'snap': 'hold', 'cs:': 'plain', 'newdef:tip': 'tipadd', 'newdef:line': 'lineadd', 'editdef:*': 'edit', '~tipsp': 'patsp', 'tipspp': 'po', 'tipspt': 'to',
    'pc:soft': 'pcs', 'pc:normal': 'pcn', 'pc:firm': 'pcf', 'pc:custom': 'pcc', 'act:pencheck': 'chk', 'finger:auto': 'fa', 'finger:draw': 'fd', 'finger:scroll': 'fm', '~pen.s': 'wid', '~sw': 'wid', '~cw': 'pull',
    '.k=line': 'kl', '.k=catmull': 'kc', '.k=bezier': 'kb', '.k=bspline': 'ks', '.k=nurbs': 'kn', '.k=tspline': 'kt', '.how=points': 'pts', '.how=trace': 'trace',
    'vk:ek=whole': 'ewh', 'vk:ek=pie': 'pie', 'vk:ek=chord': 'chord', 'vk:ek=arc': 'arc', '~n': 'sides', '~ir': 'inner', 'vk:ck=r': 'cr', 'vk:ck=s': 'cs', 'vk:ck=c': 'cc', 'vk:rcm=one': 'same', 'vk:rcm=each': 'each', '~rc': 'crn', 'vk:unshape=1': 'path', 'vk:sd=0': 'shd0', 'vk:sd=1': 'shd1', '~fxe': 'fxe', '~sdo': 'opac', '~sdb': 'smooth', '~sdf': 'sdf', '~sda': 'gang',
    'va:type=c': 'sharp', 'va:type=s': 'smo', 'va:type=y': 'sym', 'va:straight': 'strt', 'va:curved': 'crv', 'va:del': 'del', 'va:all': 'all', 'va:break': 'brk', 'va:join': 'join', 'va:close': 'close', 'va:separate': 'sep', 'va:topen': 'topen',
    'cact:del': 'del', 'cact:break': 'brk', 'cact:join': 'join', 'cact:close': 'close', 'cact:topen': 'topen',
    'va:nalign=l': 'al', 'va:nalign=cx': 'ac', 'va:nalign=r': 'ar', 'va:nalign=t': 'at', 'va:nalign=cy': 'am', 'va:nalign=b': 'ab', 'va:nalign=dx': 'dx', 'va:nalign=dy': 'dy',
    'vk:look=exact': 'exact', 'vk:look=brush': 'pbr', 'vk:st=1': 'son', 'vk:st=0': 'soff', 'vk:sgk=s': 'solid', 'vk:sgk=l': 'lin', 'vk:sgk=r': 'rad', 'vk:fgk=none': 'fnone', 'vk:fgk=s': 'solid', 'vk:fgk=l': 'lin', 'vk:fgk=r': 'rad',
    '~sga': 'gang', '~fga': 'gang', 'vk:sgx=1': 'swap', 'vk:fgx=1': 'swap', 'vk:sgmt=1': 'gmid', 'vk:fgmt=1': 'gmid', 'vk:sge=1': 'gfade', 'vk:fge=1': 'gfade', '~o': 'opac', '~fo': 'opac', 'vk:cp=r': 'er', 'vk:cp=b': 'ef', 'vk:cp=s': 'es', 'vk:j=r': 'jr', 'vk:j=m': 'jm', 'vk:j=b': 'jb',
    'vk:da=none': 'd0', 'vk:da=dash': 'd1', 'vk:da=dot': 'd2', 'vk:da=dashdot': 'd3', '~dl': 'dl', '~dg': 'dg', 'vk:pp=none': 'w0', 'vk:pp=taper': 'w1', 'vk:pp=start': 'w2', 'vk:pp=end': 'w3', 'vk:pp=swell': 'w4', 'vk:pp=pinch': 'w5', '~p0': 'wp0', '~p1': 'wp1', '~p2': 'wp2',
    'vk:xl=1': 'ratio', 'vsnap:on': 'snap', 'vsnap:n': 'sn', 'vsnap:e': 'se', 'vsnap:c': 'sc', 'vsnap:g': 'sg', 'vsnap:gd': 'sgd',
    'tf:bold': 'bold', 'tf:italic': 'ital', 'tf:underline': 'und', 'tf:color': 'tcol', 'tf:highlight': 'thl', 'tf:bullet': 'bul', 'tf:task': 'task', 'tf:para': 'body', 'tf:left': 'tl', 'tf:center': 'tc', 'tf:right': 'tr', 'tf:justify': 'tj', 'tf:ordered': 'num', 'tf:outdent': 'outd', 'tf:indent': 'ind', 'tf:clear': 'clr', 'tf:image': 'img', 'tf:collect': 'coll',
    'tls:1.2': 'ln1', 'tls:1.55': 'ln2', 'tls:1.9': 'ln3', 'tls:2.3': 'ln4', 'tps:0': 'ps1', 'tps:0.35': 'ps2', 'tps:0.8': 'ps3', 'tps:1.4': 'ps4', 'ttk:-0.02': 'ls1', 'ttk:0': 'ls2', 'ttk:0.05': 'ls3', 'ttk:0.12': 'ls4',
    '~text.fs': 'tsz', '~text.o': 'opac', 'pset:': 'pplain', 'lnke:>': 'ar1', 'lnke:<>': 'ar2', 'lnke:': 'ar0', 'lnkk:curve': 'lcv', 'lnkk:line': 'lst', 'erase.m=stroke': 'ewipe', 'erase.m=slice': 'slice', '~erase.s': 'ersz',
    'lasso.how=loop': 'lloop', 'lasso.how=tap': 'ltap', 'lasso.how=both': 'lboth', 'lasso.wd': 'lwords', 'lasso.mc=light': 'mcl', 'lasso.mc=strong': 'mcs', 'lasso.mc=off': 'mco', 'lasso.mn=finger': 'mnf', 'lasso.mn=mid': 'mnm', 'lasso.md=edges': 'mde', 'lasso.md=near': 'mdn', 'lasso.md=off': 'mdo', 'lasso.sc=all': 'scall', 'lasso.sc=layer': 'sclay', 'lasso.sc=group': 'scgrp', 'lasso.m=part': 'part', 'lasso.m=most': 'most', 'lasso.m=full': 'full', 'lasso.op=new': 'onew', 'lasso.op=add': 'oadd', 'lasso.op=sub': 'osub',
    'nudge.m=nudge': 'nud', 'nudge.m=smooth': 'nsm', 'nudge.m=width': 'nwd', 'nudge.w=thick': 'thick', 'nudge.w=thin': 'thin', 'nudge.w=taper': 'w1', 'nudge.w=start': 'w2', 'nudge.w=end': 'w3', 'nudge.w=swell': 'w4', 'nudge.w=pinch': 'w5', 'nudge.w=even': 'w0', '~nudge.r': 'reach', '~nudge.k': 'stren', 'nudge.sc=all': 'wall', 'nudge.sc=first': 'wfirst', 'nudge.sc=sel': 'wsel',
    'fill.m=lasso': 'fshape', 'fill.m=tap': 'ftap', '~fill.o': 'opac', '~fill.sm': 'smooth', 'pt:': 'plain', 'newdef:pat': 'patadd', '~fill.ps': 'patsz', '~fill.pd': 'patsp', 'gclear': 'clear', 'grul': 'grul', 'gl:x': 'glx', 'gl:y': 'gly', 'mir:on': 'mir', 'mir:4': 'mir4', 'vt:rd': 'rdn', 'vt:mid': 'fmid', 'abm:mid': 'abmid', 'abturn': 'abturn', 'abbg:': 'fnone', 'abm:full': 'abfull',
    'vq:card': 'vcard', 'vq:tap': 'vspot', 'vq:audio': 'vaud', 'vq:set': 'gear', 'tq:into=new': 'tnew', 'tq:into=card': 'ttap', 'tq:eng=chrome': 'ep',
    'pkways': 'lloop', '~p.op': 'opac', '~p.cop': 'opac', '~p.lw': 'wid', '~p.ps': 'patsz', '~p.pr': 'gang', '~p.pd': 'patsp', 'act:newpat': 'patadd', 'spt:': 'plain', 'act:offj-r': 'jr', 'act:offj-m': 'jm', 'act:offj-b': 'jb', '~p.offr': 'reach' };
  var SHWORD = { 'lk:e': 'No erasing', 'lk:s': 'No selecting', 'act:tp-make': 'Put on the path', 'act:offmake': 'Make offset', 'act:outlinestroke': 'Outline stroke', 'act:cmb-keep': 'New card beside', 'act:cmb-move': 'Into one card', 'act:nn-copy': 'Copy to new note', 'act:nn-move': 'Move to new note', 'act:alto-sel': 'Each other', 'act:alto-ab': 'The artboard', 'act:pall': 'Whole shape', 'wm:web': 'In a window', 'wm:thumb': 'Picture', 'wm:link': 'Link card' }; // (3.80) shorter words for a shelf; the whole ones show on holding
  var SHGROUPNAME = { 'Ends': 1, 'Corners': 1, 'Dashes': 1, 'Width along': 1, 'Stroke paint': 1, 'Fill': 1, 'Stroke': 1, 'Line spacing': 1, 'Between paragraphs': 1, 'Letter spacing': 1, 'Look': 1, 'Turn it into': 1, 'This one': 1, 'Add': 1, 'Catch': 1, 'Degrees': 1, 'Distances': 1 }; // groups whose buttons need the group in their name ("Ends: Round")
  var SH = { card: $('penOpts'), t: '', map: null, open: 0, pv: 0, els: [], help: '', done: null, arr: null, drag: null, none: false };
  var PK = { card: null, t: 'pick', map: null, open: 0, pv: 0, els: [], help: '', done: null, arr: null, drag: null, none: false, key: '', ways: false }, SHT = SH; // (3.80) the shelves of what is picked: the functions below work on SH, and shIn() puts PK in its place while they do
  function shIn(x, f) { var was = SH; SH = x; try { return f(); } finally { SH = was; } }
  function shOn() { return palMode() === 'shelves'; }
  function shTool() { return S.cardAct || PREF.tool; }
  function shIcon(k) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + SHI[k] + '</svg>'; }
  function shKey(el) { // what a control of a card is: the same control has the same key each time the card is made
    var d = el.dataset, i = el.tagName === 'LABEL' ? el.querySelector('input') : null, k;
    if (el.classList.contains('pcg')) return 'graph';
    if (i) { d = i.dataset; for (k in { op: 1, lw: 1, ps: 1, pr: 1, pd: 1, cop: 1, tpo: 1, tplf: 1, off: 1, offr: 1 }) if (d[k] != null) return (i.type === 'number' ? '#' : '~') + 'p.' + k; return d.abk ? '#ab.' + d.abk : d.k ? '~' + d.k + '.' + d.f : d.vk ? (i.type === 'number' ? '#' : '~') + d.vk : d.cw != null ? '~cw' : d.tipsp != null ? '~tipsp' : ''; }
    if (d.set === 'lasso.wd') return d.set; /* (3.91) a switch: its next value isn't part of its name */ if (d.set) return d.set + '=' + d.v; if (d.m) return d.k + '.m=' + d.m; if (d.vact) return 'va:' + d.vact + (d.v ? '=' + d.v : ''); if (d.vk) return 'vk:' + d.vk + '=' + d.vv;
    if (d.vq) return 'vq:' + d.vq; if (d.tq) return 'tq:' + d.tq + '=' + (d.v || d.id); if (d.act) return 'act:' + d.act;
    for (k in { brush: 1, rp: 1, cs: 1, newdef: 1, editdef: 1, finger: 1, pc: 1, vsnap: 1, cact: 1, tf: 1, tls: 1, ttk: 1, tps: 1, guide: 1, pt: 1, tfont: 1, pnew: 1, pset: 1, pcol: 1, lnke: 1, lnkk: 1, abm: 1, abgo: 1, abs: 1, gl: 1, abgrow: 1, abbg: 1, mir: 1, vt: 1, arr: 1, bop: 1, spt: 1, lk: 1, tol: 1, wm: 1, mkp: 1, pp: 1, gr: 1 }) if (d[k] != null) return k + ':' + d[k];
    for (k in { rpsave: 1, big: 1, snap: 1, gsnap: 1, gclear: 1, svgin: 1, svgout: 1, tipspp: 1, tipspt: 1, gradd: 1, abturn: 1, grul: 1, pcadd: 1, pcpal: 1 }) if (d[k] != null) return k;
    return '';
  }
  function shSpec(t) { // the shelves as they are at first, with each key's group
    if (SHELF[t] && SHELF[t].spec) return SHELF[t].spec;
    var g = {}, sh = (SHELF[t] || [[t, 1, []]]).map(function (s, i) { var ks = []; s[2].forEach(function (q, j) { q[1].split(' ').forEach(function (k) { ks.push(k); g[k] = { id: i + '.' + j, n: q[0] }; }); }); return { n: s[0], w: s[1], k: ks, hint: s[3] || '' }; });
    var sp = { sh: sh, g: g }; if (SHELF[t]) SHELF[t].spec = sp; return sp;
  }
  function shWild(k) { var m = /^([a-z]+:(?:clip=)?)/.exec(k); return m ? m[1] + '*' : ''; }
  function shPref() { var p = PREF.shelf || (PREF.shelf = {}); p.order = p.order || {}; p.dev = p.dev || {}; return p; }
  function shOrder(t) { // the user's own arrangement, or the first one. Controls added by a later version come in on their own shelf
    var o = shPref().order[t], sp = shSpec(t); if (!Array.isArray(o) || !o.length) return sp.sh;
    var have = {}; o.forEach(function (s) { s.k.forEach(function (k) { have[k] = 1; }); });
    return o.map(function (s, i) {
      var b = sp.sh.filter(function (x) { return x.n === s.n; })[0], k = s.k.slice();
      sp.sh.forEach(function (x, j) { var to = o.findIndex(function (y) { return y.n === x.n; }); if (to < 0) to = o.length - 1; if (to === i) x.k.forEach(function (q) { if (!have[q]) k.push(q); }); });
      return { n: s.n, w: b ? b.w : 3, k: k, hint: b ? b.hint : 'Empty: in Arrange, drag buttons here.' };
    });
  }
  function shDev(t, make) { var d = shPref().dev, a = d[mvKey()]; if (!a) { if (!make) return {}; a = d[mvKey()] = {}; } if (!a[t]) { if (!make) return {}; a[t] = {}; } return a[t]; }
  function shGet(t, f, i) { var o = shDev(t)[f]; return o ? o[i] : undefined; }
  function shSet(t, f, i, v) { var o = shDev(t, true); o = o[f] || (o[f] = {}); if (v == null) delete o[i]; else o[i] = v; savePref(); }
  function shDock(t, i) { var a = shGet(t, 'at', i); return a || (i ? shDev('*').dock : null) || { d: i ? 'beside' : 'rail' }; } // a side chosen once is used by every tool with no place of its own
  // The card's controls are lifted out of it (they keep their values and what they do) and the shelves are put in their place.
  function shGather(card) {
    var map = {}, seq = [], hints = [], cols = {}, done = null;
    [].forEach.call(card.querySelectorAll('button, label, svg.pcg, .where, p.err'), function (e) {
      if (e.closest('.ohead')) return;
      if (e.classList.contains('where') || e.classList.contains('err')) { if (e.textContent.trim().length > 30) hints.push(e.innerHTML); return; }
      if (e.parentNode.closest('label, button')) return;
      var d = e.dataset, c = d.sw || d.anyc || (e.classList.contains('sw') && d.c && 'p') || (e.classList.contains('swatch') && d.vk), vk = !!d.vk || d.anyv != null;
      if (c) { if (c === 'p') { if (!map['@p.c']) { map['@p.c'] = 1; seq.push('@p.c'); } return; } var ck = (vk ? '@v.' : '@') + c, cv = d.anyc ? d.cur : d.vk ? d.vv : d.c; if (!cols[ck]) { cols[ck] = ''; seq.push(ck); } if (d.anyc ? !cols[ck] : e.getAttribute('aria-pressed') === 'true') cols[ck] = cv; return; }
      if (d.eyek || d.act === 'back') return; // the Colours card has the eyedropper; nothing to go back from on a shelf
      var k = shKey(e); if (!k) k = '?' + seq.length;
      if (k === 'va:done' || k === 'cact:done') { done = [k === 'va:done' ? 'qv' : 'qc', e.textContent]; return; }
      if (k === 'vq:info') return; // in the ••• menu
      if (!map[k]) { map[k] = e; seq.push(k); }
    });
    seq.forEach(function (k) {
      if (k.charAt(0) !== '@') return;
      var b = document.createElement('button'), n = { '@pen': 'Colour', '@text': 'Colour', '@fill': 'Colour', '@p.c': 'Colour', '@p.f': 'Fill colour', '@v.c': 'Stroke colour', '@v.fc': 'Fill colour', '@v.sdc': 'Shadow colour' }[k] || { '0': 'From', m: 'Middle', '1': 'To' }[k.slice(-1)] || 'Colour'; b.type = 'button';
      b.dataset.shcol = k; b.dataset.cur = cols[k] || ''; b.setAttribute('aria-label', n); b.title = 'Opens the Colours card'; map[k] = b;
    });
    return { map: map, seq: seq, hints: hints, done: done };
  }
  function shTake(t) {
    var card = $('penOpts'); if (SH.t !== t) { SH.t = t; SH.open = 0; SH.pv = 0; if (SH.arr) SH.arr = null; }
    var ga = shGather(card), map = ga.map, seq = ga.seq, hints = ga.hints, done = ga.done;
    if (t === 'voice' || t === 'transcribe') { // the engine in use and what it has used today, always in view
      var en = t === 'voice' ? vOpt().eng : tEng(), u = vUse()[en] || {}, nk = t === 'voice' ? vNoKey(en) : VENG[en].key && !vKeys()[en], eb = document.createElement('button'); eb.type = 'button'; eb.dataset[t === 'voice' ? 'vq' : 'sharr'] = t === 'voice' ? 'set' : '2'; eb.className = 'shtx two' + (nk ? ' bad' : '');
      eb.innerHTML = '<b>' + esc(VENG[en].name.split(' ')[0]) + '</b><small>' + (nk ? 'no key' : esc(vHm(u.day === vDay() ? u.dayS : 0))) + '</small>'; eb.setAttribute('aria-label', vUseLine(en)); map[t === 'voice' ? '@eng' : '@teng'] = eb; seq.push(t === 'voice' ? '@eng' : '@teng');
    }
    var ed = t === 'vector' && S.vecSt && S.vecSt.editing ? ['qv', S.vecSt.build ? 'Finish' : 'Done'] : (t === 'vector' || t === 'curve') && S.curveSt && S.curveSt.editing ? [t === 'vector' ? 'qv' : 'qc', S.curveSt.building ? 'Finish' : 'Done'] : done;
    var head = card.querySelector('.ohead b'); SH.title = head ? head.textContent : shSpec(t).sh[0].n;
    SH.sig = ''; SH.map = map; SH.seq = seq; SH.done = ed; SH.help = hints.join('<br>'); SH.none = !seq.length; SH.ready = {};
    card.innerHTML = ''; card.className = card.className.replace(/\b(pal|pfold|mv-on|mv-rs|mv-box|mv-free)\b/g, '').trim() + (card.classList.contains('shv') ? '' : ' shv'); card.removeAttribute('style'); card.dataset.pal = 'shelves';
    SH.els = []; shRender(); shPopKeep();
  }
  function shItems(t) { // per shelf: the controls there now, in order
    var ord = shOrder(t), placed = {}, out = ord.map(function () { return []; }), sp = shSpec(t);
    ord.forEach(function (s) { s.k.forEach(function (k) { placed[k] = 1; }); });
    ord.forEach(function (s, i) { s.k.forEach(function (k) {
      if (k.slice(-1) === '*') { var w = k.slice(0, -1); SH.seq.forEach(function (q) { if (q.indexOf(w) === 0 && !placed[q]) { out[i].push({ k: q, g: sp.g[k] || { id: '?', n: '' } }); placed[q] = 1; } }); }
      else if (SH.map[k]) out[i].push({ k: k, g: sp.g[k] || sp.g[shWild(k)] || { id: '?', n: '' } });
    }); });
    SH.seq.forEach(function (q) { if (!placed[q]) { out[out.length - 1].push({ k: q, g: { id: 'x', n: 'More' } }); placed[q] = 1; } }); // nothing is ever left out
    return out;
  }
  function shNm(el, g) { // its name, with its group's where the button alone would not say ("Ends: Round")
    var n = (el.getAttribute('aria-label') || '').trim() || el.textContent.trim().replace(/^[+−○◉]\s*/, '') || el.title;
    return g && SHGROUPNAME[g.n] && n.indexOf(g.n) < 0 ? g.n + ': ' + n : n;
  }
  function shVal(i) { return i.dataset.lw != null ? '×' + Math.round(+i.value) / 100 : i.dataset.cw != null ? '×' + Math.round(Math.pow(10, +i.value / 50) * 100) / 100 : String(Math.round(+i.value * 10) / 10); }
  function shSync(l) { // a slider's number and how full it is
    var i = l.querySelector('input'), b = l.querySelector('b'); if (!i || !b) return;
    b.textContent = shVal(i); l.style.setProperty('--q', ((+i.value - +i.min) / Math.max(0.0001, +i.max - +i.min)).toFixed(3));
    var u = l.querySelector('u'); if (u) { var s = Math.max(3, Math.min(20, +i.value * 1.1)); u.style.width = u.style.height = s + 'px'; }
  }
  function shCell(it) { // a control as it looks on a shelf (made once for each card)
    var el = SH.map[it.k], k = it.k; if (SH.ready[k]) return el; SH.ready[k] = 1;
    var ic = SHICON[k] || SHICON[k.replace(/^\w+(?=\.(k|how)=)/, '')] || SHICON[shWild(k)] || (function () { var m = /^(?:brush|vector\.m|guide|pnew|pset|tf|~pen)[:=.](\w+)$/.exec(k); return m && SHI[m[1]] ? m[1] : SHI[k] ? k : ''; })();
    if (k === 'graph') { var gw = document.createElement('div'); gw.className = 'shgr'; gw.appendChild(el); SH.map[k] = gw; return gw; }
    if (el.tagName === 'LABEL') {
      var inp = el.querySelector('input'), nm = (it.k === '~sw' || it.k === '~n' || it.k === '~rc') ? { '~sw': 'Width', '~n': 'Points', '~rc': 'Corner size' }[it.k] : el.textContent.trim();
      el.className = inp.type === 'number' ? 'shn' : 'shs'; el.textContent = ''; el.removeAttribute('style'); el.dataset.nm = nm;
      if (inp.type === 'number') { el.innerHTML = '<small>' + esc(nm) + '</small>'; el.appendChild(inp); inp.removeAttribute('style'); inp.setAttribute('aria-label', nm); return el; }
      el.innerHTML = (/\.s$|^~sw$/.test(k) && k !== '~erase.s' ? '<u></u>' : shIcon(ic || 'opac')) + '<span>' + esc(nm) + '</span><b></b>'; el.appendChild(inp); inp.setAttribute('aria-label', nm); shSync(el); return el;
    }
    if (k.charAt(0) === '@') { if (k !== '@eng' && k !== '@teng') { el.className = 'shc'; var c = el.dataset.cur || (k === '@ab' ? 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)' : ''); el.innerHTML = '<i class="shd' + (/^@v\.(c|sg)/.test(k) || (k === '@p.c' && SH.map['@p.f'] && SH.map['@p.f'].dataset.shcol) ? ' ring' : '') + (c ? '' : ' none') + '" style="--c:' + (c === 'ink' ? 'var(--ink)' : esc(c || 'transparent')) + '"></i>'; } return el; }
    var n = shNm(el, it.g), dim = el.classList.contains('dim') || el.getAttribute('aria-disabled') === 'true';
    if (k.indexOf('pcol:') === 0) { el.className = 'shc'; el.removeAttribute('style'); var df = el.dataset.pcol === STICKY_C[0]; el.innerHTML = '<i class="shd" style="--c:' + esc(el.dataset.pcol) + '"></i>' + (df ? '<small class="shdf">Default</small>' : ''); el.classList.toggle('df', df); el.setAttribute('aria-label', df ? 'Default colour' : 'Sticky colour'); return el; } // (3.93.2, #325)
    el.setAttribute('aria-label', n); el.removeAttribute('style');
    if (k.indexOf('rp:') === 0) el.className = 'shw rpen' + (el.classList.contains('chg') ? ' chg' : ''); // (3.83) a ready pen: its stroke, and its name where there is room
    else if (k === 'rpsave') { el.className = 'shw rpen'; el.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 6v12M6 12h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>Save this pen</span>'; el.setAttribute('aria-label', 'Save this pen'); }
    else if (k.indexOf('abbg:#') === 0) el.className = 'shc'; else if (k.indexOf('abs:') === 0) el.className = 'shw abz'; // (3.87)
    else if (k.indexOf('gr:') === 0) { el.className = 'shc shgr1'; } // (3.87) a kept gradient: itself
    else if (k === 'gradd') { el.className = 'shc'; el.innerHTML = '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="4" stroke-dasharray="2.500 2.500"/><path d="M12 9v6M9 12h6"/></svg>'; el.setAttribute('aria-label', 'Keep this gradient'); }
    else if (k.indexOf('tfont:') === 0) { el.className = 'shc shp'; el.innerHTML = '<span style="font-family:' + esc(el.dataset.tfont) + '">Aa</span>'; }
    else if (k === 'tf:font') { el.className = 'shtx'; el.innerHTML = '<b>' + el.innerHTML.replace('▾', '').trim() + '</b>'; }
    else if (k === 'tf:size') { el.className = 'shtx big'; el.innerHTML = '<b>' + el.textContent.replace('▾', '').trim() + '</b>'; }
    else if (ic && SHI[ic]) { el.className = 'shc'; el.innerHTML = shIcon(ic); }
    else if (SH.t === 'pick' && !/^(spt|mkp|pp):./.test(k) && el.querySelector('svg')) { var sv = el.querySelector('svg').outerHTML; el.className = 'shc'; el.innerHTML = sv; }
    else if (el.querySelector('svg, canvas, img')) el.className = 'shc shp'; // a tip, line or pattern of one's own: its picture
    else { el.className = k.indexOf('tq:eng') === 0 ? 'shtx' : 'shw'; if (k.indexOf('tq:eng') === 0) el.innerHTML = '<b>' + esc(n.split(' ')[0]) + '</b>'; if (SHWORD[k]) { el.setAttribute('aria-label', n); el.textContent = SHWORD[k]; } }
    if (dim) el.classList.add('dim');
    return el;
  }
  function shCols(t, i, s, items) { // how many columns: as resized, else as made; a pressure graph needs three
    if (SH === PK && SH.byRail && !i) return Math.min(8, shGet(t, 'wr', 0) || 1); // (beside the tools it has a width of its own)
    var n = shGet(t, 'w', i) || (i && shDock(t, i).d === 'below' ? Math.max(6, s.w) : s.w), g = items.some(function (x) { return x.k === 'graph'; });
    return Math.max(g ? 3 : 1, Math.min(8, n));
  }
  function shFill(bd, items, n, flat) { // the controls in their groups, n columns wide (flat: one run of buttons, the row by a picked thing)
    bd.textContent = ''; if (flat) { var fg = document.createElement('div'), fi = document.createElement('div'); fg.className = 'shg'; fg.style.width = n * 44 + 'px'; fg.appendChild(fi); items.forEach(function (it) { var el = shCell(it); el.style.width = ''; fi.appendChild(el); }); bd.appendChild(fg); return; }
    var wc = function (el) { return SH.t === 'artboard' && el.dataset.abgo == null ? Math.min(n, el.dataset.abs || el.dataset.abgrow === '0' ? 2 : 3) : SH.t === 'pick' ? Math.max(1, Math.min(n, Math.ceil((el.textContent.trim().length * 6.9 + 17) / 44))) : Math.min(3, n); };
    var last = null, gw = null, half = n >= 6 ? n / 2 : n;
    items.forEach(function (it, j) {
      var el = shCell(it), wide = n > 1 && (el.className === 'shs' || el.className === 'shgr' || /^shw/.test(el.className));
      if (!last || last !== it.g.id) {
        last = it.g.id; var run = 0, w = 1; for (var q = j; q < items.length && items[q].g.id === last; q++) { var ce = shCell(items[q]), c = ce.className; if (SH.t === 'pick' || SH.t === 'artboard') run += /^shw/.test(c) ? wc(ce) : c === 'shs' ? Math.ceil(half) : c === 'shn' ? 1.37 : 1; else { run++; if (c === 'shs' || c === 'shgr' || /^shw/.test(c)) w = n; } }
        var g = document.createElement('div'); g.className = 'shg'; g.style.width = Math.max(w, Math.min(n, Math.ceil(run))) * 44 + 'px';
        if (n === 1 ? j > 0 : false) bd.insertAdjacentHTML('beforeend', '<hr>');
        if (n > 1 && it.g.n) { var lb = document.createElement('em'); lb.textContent = it.g.n; g.appendChild(lb); } else if (n > 1 && j) g.classList.add('gap');
        gw = document.createElement('div'); g.appendChild(gw); bd.appendChild(g);
      }
      el.style.width = wide ? (el.className === 'shs' ? half : /^shw/.test(el.className) ? wc(el) : Math.min(n, 5)) * 44 + 'px' : '';
      gw.appendChild(el);
    });
  }
  function shShown(t) { // the shelves to show beside the primary: the pinned ones, and the one open (or looked at) now
    var ord = shOrder(t), o = []; for (var i = 1; i < ord.length; i++) if (shGet(t, 'pin', i) || i === (SH.pv || SH.open)) o.push(i); return o;
  }
  var SHPIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 7 4 4H6l4-4ZM12 14v7"/></svg>', SHCH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';
  function shRender() { // (3.83.1) a blur caused by taking out a focused box could call this again half way ("node to be removed is no longer a child"): the second call waits
    var S0 = SH; if (S0.rend) { S0.again = true; return; }
    S0.rend = true;
    try { shRender0(); } catch (e) { if (!(e && e.name === 'NotFoundError')) throw e; }
    finally { S0.rend = false; if (S0.again) { S0.again = false; shIn(S0, shRender); } }
  }
  function shRender0() {
    var card = SH.card, t = SH.t, ord = shOrder(t), it = shItems(t), show = [0].concat(shShown(t)), keep = SH.scr || {}; SH.scr = null; if (!SH.map) return;
    SH.items = it;
    SH.els.forEach(function (e, i) { if (e) { { var b0 = e.querySelector('.shbd'); keep[i] = b0.scrollTop || b0.scrollLeft; } if (show.indexOf(i) < 0) { e.remove(); SH.els[i] = null; } } });
    show.forEach(function (i) {
      var s = ord[i], e = SH.els[i], fresh = !e;
      if (fresh) {
        e = SH.els[i] = document.createElement('div'); e.className = 'shelf'; e.dataset.sh = i; e.setAttribute('role', 'group');
        e.innerHTML = (i ? '<div class="shhd"><span></span><button type="button" data-shpin aria-label="Pin: keep this shelf open">' + SHPIN + '</button></div>' : '') + '<div class="shbd"></div>' + (i ? '' : '<div class="shft"></div>') + '<i class="shrs" aria-hidden="true"></i>';
        card.appendChild(e);
      }
      e.setAttribute('aria-label', i ? s.n : SH.title); e.classList.toggle('pv', i > 0 && i === SH.pv && i !== SH.open && !shGet(t, 'pin', i));
      if (t === 'pick') e.classList.add('pks');
      if (i) { e.querySelector('.shhd span').textContent = s.n; e.querySelector('[data-shpin]').setAttribute('aria-pressed', String(!!shGet(t, 'pin', i))); }
      else {
        var f = (SH.done ? '<button type="button" class="shdn" data-' + SH.done[0] + '="' + (SH.done[2] || 'done') + '">' + SH.done[1] + '</button>' : '') + '<div class="shar">';
        for (var j = 1; j < ord.length; j++) f += '<button type="button" data-sharr="' + (j + 1) + '" class="' + (it[j].length ? '' : 'none') + '" aria-pressed="' + (show.indexOf(j) > 0) + '" aria-label="Shelf ' + (j + 1) + ': ' + esc(ord[j].n) + '"><span>' + (j + 1) + '</span>' + SHCH + '</button>';
        if (SH.arr && ord.length < 5) f += '<button type="button" data-shadd aria-label="Add a shelf"><span>+</span></button>';
        f += SH.arr ? '<button type="button" class="shdn" data-sharrok>Done</button>' : '<button type="button" class="shdots" data-shmenu aria-label="Help, arrange and more">•••</button>';
        e.querySelector('.shft').innerHTML = f + '</div>';
      }
    });
    card.classList.toggle('edit', !!SH.arr);
    if (SH.arr) { var nt = document.createElement('div'); nt.className = 'shnote'; nt.textContent = 'Drag a button to another place. To another shelf: drag it over an arrow.'; var on0 = card.querySelector('.shnote'); if (!on0) card.appendChild(nt); } else { var on1 = card.querySelector('.shnote'); if (on1) on1.remove(); }
    shPlace(keep);
  }
  function shRow() { return !!S.typing && SH.t === 'type' && palPhone(); } // (B) on a phone, while typing: the primary lies just above the keys
  function shKb() { var vv = window.visualViewport; return vv ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0; }
  function shRoom() { // the part of the screen shelves may use, and the rail they start from
    var T = $('tools'), W = innerWidth, H = innerHeight, kb = shKb(), hi = 8, lo = kb ? H - kb - 8 : H - 12;
    var rail = (SH === PK && pkWays()) || mvShown(T.querySelector('.tl-wscol') || T.querySelector('.tool-row') || T) || (function () { var a = tlAnchor(); return a && a.width ? a : { left: 8, right: 8, top: 120, bottom: 160, width: 0 }; })();
    var onR = (rail.left + rail.right) / 2 > W / 2, wide = rail.right - rail.left > W * 0.45 || lies(rail);
    [$('topChrome') && $('topChrome').querySelector('.bar'), $('tabBar'), T.querySelector('.tl-wstop')].forEach(function (e) { var r = e && mvShown(e); if (lies(r) && r.top < H / 3 && r.height < H / 3 && (onR || r.left < W / 2)) hi = Math.max(hi, r.bottom + 6); });
    if (!kb && !shRow()) ['menuFab', 'viewCtl'].forEach(function (id) { var r = mvShown($(id)); if (r && palPhone() && r.top > H * 0.6) lo = Math.min(lo, r.top - 4); });
    if (lo - hi < 190) hi = Math.max(8, lo - 190); // a phone on its side: over the workspace row rather than a few buttons high
    if (SH === PK && !onR) { var lp = mvShown(T.querySelector('.tl-wslayers')); if (lp && lp.left > W / 2) W = Math.round(lp.left) + 2; } // (3.80) the Layers pill lies over these
    return { W: W, H: H, hi: Math.round(hi), lo: Math.round(lo), rail: rail, onR: onR, wide: wide, kb: kb };
  }
  function shSize(e, i, n, max, keep, onR) { // fill to n columns, at most max high; more scrolls inside
    var t = SH.t, ord = shOrder(t), row = shRow() || SH.lie, bd = e.querySelector('.shbd'), sig = n + (row && !i ? 'r' : ''), hh = shGet(t, 'h', i);
    if (e._sig !== sig || e._it !== SH.items[i]) { e._sig = sig; e._it = SH.items[i]; if (SH.items[i].length) shFill(bd, SH.items[i], n); else bd.innerHTML = i || !SH.help ? '<p class="shno">' + esc(i ? ord[i].hint || 'Nothing here just now.' : '') + '</p>' : '<p class="shno">' + SH.help + '</p>'; var kp = keep && keep[i]; if (kp) { bd.scrollTop = kp; bd.scrollLeft = kp; } }
    e.style.width = row && !i ? '' : n * 44 + 10 + 'px'; e.classList.toggle('sh1', n === 1 && !(row && !i)); e.classList.toggle('shr', onR); e.dataset.n = n;
    bd.style.maxHeight = ''; if (row && !i) return;
    var ex = e.offsetHeight - bd.offsetHeight, lim = Math.max(60, Math.min(max, hh ? Math.max(120, hh) : max) - ex); bd.style.maxHeight = lim + 'px'; e.classList.toggle('shsc', bd.scrollHeight > lim + 1);
  }
  // Where each shelf goes. Its place is the user's (beside, below, the other side, or where it was dropped); the app only
  // moves one when the keyboard or the edge of the screen would hide it, and it is back as soon as there is room again.
  function shPlace(keep) {
    if (SH === PK && !SH.byRail) { if (keep) SH.keep = keep; return SH.api.place(); } // (3.80) by the picked thing: the drawing engine says where that is
    var t = SH.t, card = SH.card; if (!shOn() || !SH.map || !card.classList.contains('shv') || (SH === SHT && !$('tools').classList.contains('opts'))) return;
    var R = shRoom(), row = shRow(), ord = shOrder(t), p = SH.els[0], W = R.W, full = R.lo - R.hi; if (!p) return;
    function size(e, i, n, max) { shSize(e, i, n, max, keep, R.onR); }
    if (SH === PK) { pkTall(p); document.documentElement.classList.toggle('pk-rail', !PK.ways && !!pkTool()); }
    function put(e, x, y) { e.style.left = Math.round(x) + 'px'; e.style.top = Math.round(y) + 'px'; }
    var lie = SH.lie = !row && R.wide && SH !== PK && shDock(t, 0).x == null && barsP().shelf !== 'stand', dnw = lie && R.rail.top <= R.H / 2, flat = row || lie; if (lie) R.onR = false; // (3.97, #331) along a lying tool bar: the first shelf in one row, the others above it (or below)
    p.classList.toggle('shrow', flat); p.classList.toggle('shlie', lie); p.classList.toggle('dnw', dnw);
    var it0 = SH.items[0], n0 = SH.none ? Math.min(5, Math.floor((W - 90) / 44)) : shCols(t, 0, ord[0], it0), used = [];
    if (SH !== PK && t === 'vector' && n0 === 1 && shGet(t, 'w', 0) == null && !R.wide && !palPhone() && !R.kb) { // (3.85) with Round, From the middle, Mirror and Done it is 764 px high: two columns where that would lie over the Map button (a tablet on its side)
      var mb = mvShown(document.querySelector('.qn-modebtn')) || mvShown($('viewCtl')); if ((mb && mb.top > R.H / 2 ? mb.top - 6 : R.lo) - R.hi < 764) n0 = 2;
    }
    var full0 = !R.wide || shDock(t, 0).x != null ? full : R.rail.top > R.H / 2 ? R.rail.top - 8 - R.hi : R.lo - R.rail.bottom - 8; if (full0 < 200) full0 = full;
    size(p, 0, n0, full0);
    if (!flat && !SH.none && shGet(t, SH === PK ? 'wr' : 'w', 0) == null) for (var more = n0; more < 4; ) { var pb = p.querySelector('.shbd'); if (pb.scrollHeight * 0.6 <= pb.clientHeight) break; size(p, 0, ++more, full0); } // hardly any of it would show (a phone on its side): wider, so that it does
    if (row) put(p, 6, R.lo + 2 - p.offsetHeight);
    else if (lie) { var lx = Math.round(Math.max(6, Math.min(W - 6 - p.offsetWidth, (R.rail.left + R.rail.right - p.offsetWidth) / 2))); p.style.setProperty('--shx', lx + 'px'); put(p, lx, dnw ? R.rail.bottom + 6 : R.rail.top - 6 - p.offsetHeight); }
    else {
      var d0 = shDock(t, 0), pw = p.offsetWidth, ph = p.offsetHeight, px, py;
      if (d0.x != null) { px = 6 + d0.x * Math.max(0, W - 12 - pw); py = Math.max(R.hi, Math.min(R.lo - ph, 8 + d0.y * Math.max(0, R.H - 16 - ph))); }
      else if (R.wide) { var tb0 = [].filter.call($('tools').querySelectorAll('.mv-on [aria-pressed="true"][data-tool]'), function (q) { return q.offsetWidth; })[0], tc = tb0 && SH !== PK ? tb0.getBoundingClientRect() : R.rail; px = Math.max(6, Math.min(W - 6 - pw, (tc.left + tc.right - pw) / 2)); py = R.rail.top > R.H / 2 ? Math.max(R.hi, R.rail.top - 8 - ph) : R.rail.bottom + 8; py = Math.max(8, Math.min(R.lo - ph, py)); }
      else { px = R.onR ? R.rail.left - 6 - pw : R.rail.right + 6; px = Math.max(6, Math.min(W - 6 - pw, px)); py = Math.max(R.hi, Math.min(R.rail.top, R.lo - ph - (ord.some(function (s, i) { return i && shDock(t, i).d === 'below'; }) && R.lo - R.hi - ph >= 156 ? 194 : 0))); } // a shelf kept below: its room is kept too, so nothing jumps when it opens
      put(p, px, py);
    }
    var pr = { l: p.offsetLeft, t: p.offsetTop, r: p.offsetLeft + p.offsetWidth, b: p.offsetTop + p.offsetHeight }; if (getComputedStyle(p).position === 'fixed') { pr = { l: parseFloat(p.style.left), t: parseFloat(p.style.top) }; pr.r = pr.l + p.offsetWidth; pr.b = pr.t + p.offsetHeight; }
    var side = lie ? pr.l : row ? (R.onR ? R.rail.left - 6 : Math.max(6, R.rail.right + 6)) : R.onR ? pr.l - 6 : pr.r + 6, under = pr.b + 6, oth = R.hi, top = flat ? R.hi : pr.t;
    shShown(t).forEach(function (i) {
      var e = SH.els[i], d = shDock(t, i), n = shCols(t, i, ord[i], SH.items[i]), min = SH.items[i].some(function (x) { return x.k === 'graph'; }) ? 3 : 1, bottom = flat && !dnw ? pr.t - 6 : R.lo, w, ok = false;
      n = Math.min(n, Math.floor((W - 22) / 44));
      var room = R.onR ? side - 6 : W - 6 - side, cols = function (q) { return Math.floor((q - 10) / 44); };
      if (d.x != null && !row) { size(e, i, n, full); w = e.offsetWidth; put(e, 6 + d.x * Math.max(0, W - 12 - w), Math.max(R.hi, Math.min(R.lo - e.offsetHeight, 8 + d.y * Math.max(0, R.H - 16 - e.offsetHeight)))); ok = true; }
      else if (d.d === 'below' && !flat) {
        var bn = Math.min(n, cols(R.onR ? pr.r - 6 : W - 6 - pr.l)); size(e, i, bn, full); // below the primary, if enough of it shows there
        if (R.lo - under >= Math.min(e.offsetHeight, 148)) { size(e, i, bn, R.lo - under); w = e.offsetWidth; put(e, R.onR ? pr.r - w : pr.l, under); under += e.offsetHeight + 6; ok = true; }
        else if (shGet(t, 'w', i) == null) n = ord[i].w;
      } else if (d.d === 'other' && !flat) { size(e, i, n, R.lo - oth); w = e.offsetWidth; var ox = R.onR ? 6 : W - 6 - w; if (R.onR ? ox + w < pr.l : ox > pr.r) { put(e, ox, oth); oth += e.offsetHeight + 6; ok = true; } }
      if (ok) return;
      var c = Math.min(n, cols(room)); if (c < Math.min(n, min === 3 ? 3 : n > 2 ? 2 : 1)) { c = Math.min(n, cols(W - 12 - (flat ? 0 : pr.r - pr.l + 6))); side = null; } // no room beside: over the one there
      size(e, i, Math.max(min, c), dnw ? R.lo - pr.b - 6 : flat ? bottom - R.hi : full); w = e.offsetWidth;
      var x = side == null ? (R.onR ? 6 : W - 6 - w) : R.onR ? side - w : side, h = e.offsetHeight; x = Math.max(6, Math.min(W - 6 - w, x));
      put(e, x, dnw ? pr.b + 6 : flat ? Math.max(R.hi, bottom - h) : Math.max(R.hi, Math.min(top, bottom - h))); side = R.onR ? x - 6 : x + w + 6;
    });
    if (SH === SHT) pkSoon();
  }
  function shOpen(i) { SH.pv = 0; if (window.QNUsage) QNUsage.layout('shelf:' + SH.t, { n: i + 1 }); SH.open = i; if (SH === PK) SH.api.refill(); else shRender(); }
  function shCloseLoose() { // a line is started: the shelf that isn't pinned goes (only taken off the screen; nothing is made again)
    var i = SH.open; SH.open = 0; SH.pv = 0; shPop(null); if (!i || shGet(SH.t, 'pin', i)) return;
    var e = SH.els[i]; if (e) { e.remove(); SH.els[i] = null; } var a = SH.card.querySelector('[data-sharr="' + (i + 1) + '"]'); if (a) a.setAttribute('aria-pressed', 'false');
  }
  function shDraws(e) { // does this touch on the page start a line (or a shape, a rub…) with the tool in hand?
    var t = PREF.tool; if (!{ pen: 1, fill: 1, erase: 1, nudge: 1, curve: 1, artboard: 1, link: 1, text: 1, vector: 1 }[t] || (t === 'vector' && INKOPT.vector.m === 'node')) return false;
    return e.pointerType !== 'touch' || PREF.finger === 'draw' || (!PREF.penSeen && PREF.finger !== 'scroll');
  }
  function fontSizeOf(ed, a) { // the size shown for the text: its own, else what the box really uses (17 unless the box says otherwise)
    var v = parseInt(a && a.fontSize, 10); if (v) return v;
    try { v = Math.round(parseFloat(getComputedStyle(ed.view.dom).fontSize)); } catch (e) {}
    return v || 17;
  }
  function shFmt(ed) { // the caret moved: Type's buttons show what is on there (nothing is made again)
    if (SH.t !== 'type' || !SH.map || !shOn()) return; SH.sig = '';
    for (var k in SH.map) if (k.indexOf('tf:') === 0) { var f = k.slice(3), b = SH.map[k]; b.classList.remove('dim'); b.removeAttribute('aria-disabled'); if (FMT_STATE[f]) b.setAttribute('aria-pressed', String(!!FMT_STATE[f](ed))); }
    var a = ed.getAttributes('textStyle'), z = SH.map['tf:size'], fo = SH.map['tf:font'];
    if (z && z.className === 'shtx big') z.innerHTML = '<b>' + fontSizeOf(ed, a) + '</b>';
    if (fo && fo.className === 'shtx') { var ff = a.fontFamily || '', fn = (allFonts().filter(function (x) { return x[0] === ff; })[0] || ['', 'Sans'])[1].replace(' (standard)', ''); fo.innerHTML = '<b><span style="font-family:' + esc(ff || 'var(--font)') + '">' + esc(fn) + '</span></b>'; }
  }
  // A slider on a narrow shelf is a button with its number: drag it (up is more), or tap it for a full slider beside it.
  function shPop(l) {
    var o = document.querySelector('.shpop'); if (o) o.remove(); if (!l) return;
    var src = l.querySelector('input'), p = document.createElement('div'), r = l.getBoundingClientRect(), W = innerWidth, w = Math.min(230, W - 16); p.className = 'shpop'; p._for = l; p._x = SH; for (var pk in SH.map) if (SH.map[pk] === l) p._k = pk;
    p.innerHTML = '<span>' + esc(l.dataset.nm) + '</span><b></b><input type="range" min="' + src.min + '" max="' + src.max + '" step="' + (src.step || 1) + '" aria-label="' + esc(l.dataset.nm) + '">';
    var i = p.querySelector('input'); i.value = src.value; p.querySelector('b').textContent = shVal(src); (SH === PK ? document.body : $('tools')).appendChild(p);
    p.style.width = w + 'px'; p.style.left = Math.round(Math.max(8, Math.min(W - w - 8, r.left > W / 2 ? r.left - w - 10 : r.right + 10))) + 'px'; p.style.top = Math.round(Math.max(8, Math.min(innerHeight - shKb() - p.offsetHeight - 8, r.top + r.height / 2 - p.offsetHeight / 2))) + 'px';
    function go(e, kind) { e.stopPropagation(); var to = p._for.querySelector('input'); to.value = i.value; shFire(to, kind); p.querySelector('b').textContent = shVal(to); }
    i.addEventListener('input', function (e) { go(e, 'input'); }); i.addEventListener('change', function (e) { go(e, 'change'); });
  }
  function shPopKeep() { var o = document.querySelector('.shpop'); if (o && o._x === SH) { var l = SH.map[o._k]; if (l && l.isConnected) o._for = l; else o.remove(); } } // the shelves were made again while a slider's pop-up is open: it goes on with the new button
  function shFire(i, kind) { i.dispatchEvent(new Event(kind, { bubbles: true })); }
  shWire($('penOpts'), SHT);
  document.addEventListener('pointerdown', function (e) { var o = document.querySelector('.shpop'); if (o && !o.contains(e.target) && !o._for.contains(e.target)) o.remove(); }, true);
  if (window.visualViewport) { var shVt = 0, shVf = function () { cancelAnimationFrame(shVt); shVt = requestAnimationFrame(function () { if (shOn() && $('tools').classList.contains('opts')) shPlace(); else pkSoon(); }); }; visualViewport.addEventListener('resize', shVf); addEventListener('resize', function () { setTimeout(shVf, 200); }); }
  function shWire(card, X) { // what fingers and pens do on a set of shelves (X: which one)
    var hold = 0, held = false, sl = null, hov = 0, quiet = false;
    function on(k, f, cap) { card.addEventListener(k, function (e) { return shIn(X, function () { return f(e); }); }, !!cap); }
    on('input', function (e) { SH.sig = ''; var l = e.target.closest('.shs'); if (l) shSync(l); });
    on('change', function (e) { if (e.target.dataset.k) savePref(); });
    on('click', function (e) {
      if (!card.classList.contains('shv')) return;
      if (quiet) { quiet = false; e.stopPropagation(); e.preventDefault(); return; }
      if (e.target.closest('.sh1 .shs, .shh .shs')) e.preventDefault(); // (a label would pass the tap to its hidden slider)
      var b = e.target.closest('button'); if (!b) return; var t = SH.t;
      if (b.dataset.sharr) { e.stopPropagation(); var i = +b.dataset.sharr - 1; if (SH.els[i] && !SH.pv) { if (shGet(t, 'pin', i)) shSet(t, 'pin', i, null); shOpen(0); } else shOpen(i); return; }
      if (b.hasAttribute('data-shpin')) { e.stopPropagation(); var j = +b.closest('.shelf').dataset.sh, on = !shGet(t, 'pin', j); shSet(t, 'pin', j, on ? 1 : null); SH.open = on ? (SH.open === j ? 0 : SH.open) : j; return shRender(); }
      if (b.hasAttribute('data-shmenu')) { e.stopPropagation(); return shMenu(b); }
      if (b.hasAttribute('data-shadd')) { e.stopPropagation(); return shAdd(); }
      if (b.hasAttribute('data-sharrok')) { e.stopPropagation(); return shArrange(false); }
      if (SH.arr && b.closest('.shbd')) { e.stopPropagation(); e.preventDefault(); return; }
      if (b.dataset.shcol) { e.stopPropagation(); return colourPop(b, X === PK ? pkTarget(b.dataset.shcol, b) : shTarget(b.dataset.shcol, b)); }
      if (X === PK && b.closest('.shbd')) PK.acted = performance.now();
      if (b.hasAttribute('data-pkways')) { e.stopPropagation(); PK.ways = !PK.ways; return PK.api.refill(); }
    }, X === PK); // (the picked things' buttons have their own handler on the same element: this one comes first)
    // Hold an arrow (or hover over it with a pen or mouse): that shelf shows for as long as you hold.
    function look(i) { shIn(X, function () { look0(i); }); }
    function look0(i) { if (SH.pv === i || SH.els[i]) return; SH.pv = i; shRender(); }
    function unlook() { shIn(X, function () { if (!SH.pv) return; SH.pv = 0; shRender(); }); }
    on('pointerdown', function (e) {
      quiet = false; clearTimeout(hov); if (!card.classList.contains('shv')) return;
      if (S.canvas && S.canvas.active() && e.target.closest('.shelf') && !e.target.closest('input[type=number]')) e.preventDefault(); // the keyboard stays while a shelf is used
      var a = e.target.closest('[data-sharr]'), l = !SH.arr && e.target.closest('.sh1 .shs, .shrow .shs, .shh .shs');
      if (a && !SH.arr) { held = false; clearTimeout(hold); var i = +a.dataset.sharr - 1; hold = setTimeout(function () { held = true; look(i); }, 320); var pid = e.pointerId;
        var end = function (ev) { if (ev.pointerId !== pid) return; document.removeEventListener('pointerup', end, true); document.removeEventListener('pointercancel', end, true); clearTimeout(hold); if (held) { held = false; quiet = ev.type === 'pointerup' && !!(ev.target.closest && ev.target.closest('.shelf')); unlook(); } else if (X.pv) X.pv = 0; };
        document.addEventListener('pointerup', end, true); document.addEventListener('pointercancel', end, true); return; }
      if (!l) return;
      var inp = l.querySelector('input'); sl = { l: l, i: inp, id: e.pointerId, x: e.clientX, y: e.clientY, v: +inp.value, on: false, sc: !!l.closest('.shsc') }; try { l.setPointerCapture(e.pointerId); } catch (x) {}
    });
    on('pointermove', function (e) {
      if (!sl || e.pointerId !== sl.id) return;
      var dx = e.clientX - sl.x, dy = sl.y - e.clientY; if (!sl.on) { if (Math.hypot(dx, dy) < 7) return; sl.on = true; shPop(null); sl.ax = Math.abs(dx) > Math.abs(dy); sl.l.classList.add('drag'); }
      var i = sl.i, sp = +i.max - +i.min, v = sl.v + (sl.ax ? dx : dy) / 170 * sp, st = +i.step || 1; v = Math.max(+i.min, Math.min(+i.max, Math.round(v / st) * st)); if (+i.value !== v) { i.value = v; shFire(i, 'input'); }
    });
    function slEnd(e) { if (!sl || e.pointerId !== sl.id) return; var s = sl; sl = null; s.l.classList.remove('drag'); if (s.on) { quiet = e.type === 'pointerup'; setTimeout(function () { quiet = false; }, 60); shFire(s.i, 'change'); } else if (e.type === 'pointerup') { var o = document.querySelector('.shpop'); shPop(o && o._for === s.l ? null : s.l); } }
    on('pointerup', slEnd); on('pointercancel', slEnd);
    on('pointerover', function (e) { if (e.pointerType === 'touch' || e.buttons || SH.arr) return; var a = e.target.closest('[data-sharr]'); if (!a) return; clearTimeout(hov); hov = setTimeout(function () { look(+a.dataset.sharr - 1); }, 300); });
    on('pointerout', function (e) { if (e.pointerType === 'touch') return; var a = e.target.closest('[data-sharr]'); if (!a || (e.relatedTarget && a.contains(e.relatedTarget))) return; clearTimeout(hov); if (!e.buttons) unlook(); });
    // ---- Moving a shelf by its name (the primary by its •••), resizing it by its corner, arranging its buttons ----
    on('pointerdown', function (e) {
      if (!card.classList.contains('shv') || SH.drag) return;
      var sh = e.target.closest('.shelf'); if (!sh) return; var i = +sh.dataset.sh, rs = e.target.closest('.shrs'), hd = !rs && !SH.arr && !e.target.closest('[data-shpin]') && (e.target.closest('.shhd') || e.target.closest('[data-shmenu]')), cell = SH.arr && !rs && e.target.closest('.shbd [class^=sh]:not(.shg)');
      if (cell && !cell.matches('.shc, .shs, .shn, .shtx, .shw, .shgr')) cell = cell.closest('.shc, .shs, .shn, .shtx, .shw, .shgr');
      if (!rs && !hd && !cell) return; if ((shRow() || SH.lie) && !cell && !(hd && !shRow())) return;
      var r = sh.getBoundingClientRect(), D = SH.drag = { k: rs ? 'size' : cell ? 'cell' : 'move', sh: sh, i: i, id: e.pointerId, x: e.clientX, y: e.clientY, r: r, on: false, cell: cell, n: X === PK && !i ? +sh.dataset.n : Math.round((r.width - 10) / 44) };
      if (rs || cell) e.preventDefault(); if (cell) e.stopPropagation();
      document.addEventListener('pointermove', mv, true); document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
    }, true);
    function zones(D) { // where a shelf fits: beside the primary, below it, along the other side
      var R = shRoom(), p = SH.els[0].getBoundingClientRect(), z = [], w = D.r.width, h = D.r.height, bx = R.onR ? p.left - 6 - w : p.right + 6, ow = Math.min(w, 98);
      z.push(['beside', bx, p.top, w, Math.min(h, R.lo - p.top)]);
      if (R.lo - R.hi - p.height >= 156) { var bw = Math.min(274, R.onR ? p.right - 6 : R.W - 6 - p.left), by = Math.min(p.bottom + 6, R.lo - 188); z.push(['below', R.onR ? p.right - bw : p.left, by, bw, R.lo - by]); }
      z.push(['other', R.onR ? 6 : R.W - 6 - ow, R.hi, ow, Math.min(h, (R.lo - R.hi) * 0.6)]);
      return z.filter(function (q) { return q[1] >= 0 && q[1] + q[3] <= R.W + 1; });
    }
    function mv(e) { shIn(X, function () { mv0(e); }); }
    function up(e) { shIn(X, function () { up0(e); }); }
    function mv0(e) {
      var D = SH.drag; if (!D || e.pointerId !== D.id) return; var dx = e.clientX - D.x, dy = e.clientY - D.y, t = SH.t;
      if (!D.on) { if (Math.hypot(dx, dy) < (D.k === 'size' ? 3 : 8)) return; D.on = true; clearTimeout(hold); document.documentElement.classList.add('sh-drag'); shPop(null); try { D.sh.setPointerCapture(D.id); } catch (x) {}
        if (D.k === 'move' && D.i && !(X === PK && !PK.byRail)) { D.z = zones(D).map(function (q) { var b = document.createElement('div'); b.className = 'shzone'; b.textContent = { beside: 'Beside', below: 'Below', other: 'Other side' }[q[0]]; b.style.cssText = 'left:' + q[1] + 'px;top:' + q[2] + 'px;width:' + q[3] + 'px;height:' + q[4] + 'px'; $('tools').appendChild(b); return { k: q[0], b: b, r: q }; }); }
        if (D.k === 'move') D.sh.classList.add('lift');
        if (D.k === 'cell') { D.g = D.cell.cloneNode(true); D.g.className += ' shgh'; D.g.style.width = D.cell.offsetWidth + 'px'; (X === PK ? document.body : $('tools')).appendChild(D.g); D.cell.classList.add('from'); } }
      e.preventDefault(); e.stopPropagation();
      if (D.k === 'size') {
        var n = Math.max(1, Math.min(Math.floor((innerWidth - 22) / 44), Math.round(D.n + (D.sh.classList.contains('shr') ? -dx : dx) / 44))), h = Math.round(D.r.height + dy);
        if (n !== D.ln) { D.ln = n; var wk = X === PK && PK.byRail && !D.i ? 'wr' : 'w'; shDev(t, true)[wk] = Object.assign({}, shDev(t)[wk], (function () { var o = {}; o[D.i] = n; return o; })()); }
        var hs = Object.assign({}, shDev(t).h); hs[D.i] = Math.max(120, h); shDev(t, true).h = hs; shPlace();
      } else if (D.k === 'move') {
        D.sh.style.left = Math.round(Math.max(2, Math.min(innerWidth - D.r.width - 2, D.r.left + dx))) + 'px'; D.sh.style.top = Math.round(Math.max(2, Math.min(innerHeight - 40, D.r.top + dy))) + 'px';
        if (D.z) { D.hot = null; D.z.forEach(function (z) { var q = z.r, on = !D.hot && e.clientX >= q[1] - 8 && e.clientX <= q[1] + q[3] + 8 && e.clientY >= q[2] - 8 && e.clientY <= q[2] + q[4] + 8; z.b.classList.toggle('on', on); if (on) D.hot = z.k; }); }
      } else {
        D.g.style.left = e.clientX - D.cell.offsetWidth / 2 + 'px'; D.g.style.top = e.clientY - 30 + 'px';
        var el = document.elementFromPoint(e.clientX, e.clientY), ar = el && el.closest && el.closest('[data-sharr]'), bd = el && el.closest && el.closest('.shelf'), c = el && el.closest && el.closest('.shbd .shc, .shbd .shs, .shbd .shn, .shbd .shtx, .shbd .shw, .shbd .shgr');
        clearTimeout(D.ot); if (ar) { var ai = +ar.dataset.sharr - 1; if (!SH.els[ai]) D.ot = setTimeout(function () { shIn(X, function () { var cell0 = D.cell; SH.open = ai; shRender(); cell0.classList.add('from'); }); }, 380); }
        [].forEach.call(card.querySelectorAll('.into'), function (x) { x.classList.remove('into', 'aft'); });
        D.to = null; if (c && c !== D.cell) { var cr = c.getBoundingClientRect(), aft = c.classList.contains('shs') || +c.closest('.shelf').dataset.sh === 0 && SH.els[0].classList.contains('sh1') ? e.clientY > cr.top + cr.height / 2 : e.clientX > cr.left + cr.width / 2; c.classList.add('into'); if (aft) c.classList.add('aft'); D.to = { i: +c.closest('.shelf').dataset.sh, c: c, aft: aft }; }
        else if (bd && !c && !ar) D.to = { i: +bd.dataset.sh, c: null };
      }
    }
    function up0(e) {
      var D = SH.drag; if (!D || e.pointerId !== D.id) return; SH.drag = null; var t = SH.t;
      document.removeEventListener('pointermove', mv, true); document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true); document.documentElement.classList.remove('sh-drag');
      if (!D.on) return; quiet = e.type === 'pointerup'; setTimeout(function () { quiet = false; }, 60); e.stopPropagation();
      if (D.k === 'size') { var bd = D.sh.querySelector('.shbd'); if (D.sh.offsetHeight >= D.sh.offsetHeight - bd.offsetHeight + bd.scrollHeight - 2) shSet(t, 'h', D.i, null); else savePref(); if (window.QNUsage) QNUsage.layout('shelf-size:' + t, { n: D.i + 1 }); shPlace(); }
      else if (D.k === 'move') {
        (D.z || []).forEach(function (z) { z.b.remove(); }); D.sh.classList.remove('lift');
        if (e.type === 'pointerup') { var r = D.sh.getBoundingClientRect(), H = innerHeight, W = innerWidth, at = D.hot ? { d: D.hot } : { x: Math.max(0, Math.min(1, (r.left - 6) / Math.max(1, W - 12 - r.width))), y: Math.max(0, Math.min(1, (r.top - 8) / Math.max(1, H - 16 - r.height))) };
          var rl = shRoom().rail; if (X === PK && !PK.byRail) { if (D.i && PK.home[D.i] && Math.hypot(r.left - PK.home[D.i][0], r.top - PK.home[D.i][1]) < 30) at = null; }
          else if (!D.i && Math.abs(r.left - rl.right - 6) < 24 && Math.abs(r.top - rl.top) < 60) at = null; // the primary put back beside the rail
          if (D.hot) { shDev('*', true).dock = { d: D.hot }; if (D.hot === 'below' || (shGet(t, 'w', D.i) && D.hot !== shDock(t, D.i).d)) shSet(t, 'w', D.i, null); }
          shSet(t, 'at', D.i, at); if (window.QNUsage) QNUsage.layout('shelf-move:' + t, { to: D.hot || 'free' }); }
        shPlace();
      } else { clearTimeout(D.ot); if (D.g) D.g.remove(); D.cell.classList.remove('from'); [].forEach.call(card.querySelectorAll('.into'), function (x) { x.classList.remove('into', 'aft'); }); if (D.to && e.type === 'pointerup') shMove(D.cell, D.to); }
    }
    // Arranging: a control goes before or after another one, on the same shelf or another
    function keyOf(el) { for (var k in SH.map) if (SH.map[k] === el) return k; return ''; }
    function shMove(cell, to) {
      var t = SH.t, k = keyOf(cell); if (!k) return; var ord = shOrder(t).map(function (s) { return { n: s.n, k: s.k.slice() }; });
      ord.forEach(function (s) { var a = s.k.indexOf(k); if (a >= 0) s.k.splice(a, 1); });
      var L = ord[to.i].k, at = L.length; if (to.c) { var q = keyOf(to.c); at = L.indexOf(q); if (at < 0) { // it came in as one of its kind (x:*): these get places of their own
          var w = shWild(q), a2 = L.indexOf(w); if (a2 >= 0) { var ex = SH.items[to.i].map(function (x) { return x.k; }).filter(function (x) { return x !== k && shWild(x) === w && L.indexOf(x) < 0; }); L.splice.apply(L, [a2, 0].concat(ex)); } at = L.indexOf(q); } if (at < 0) at = L.length; else if (to.aft) at++; }
      L.splice(at, 0, k); shPref().order[t] = ord; savePref(); if (window.QNUsage) QNUsage.layout('shelf-arrange:' + t, {}); shRender();
    }
  }
  function shAdd() { var t = SH.t, ord = shOrder(t).map(function (s) { return { n: s.n, k: s.k.slice() }; }); if (ord.length > 4) return; var n = 'My shelf', q = 1; while (ord.some(function (s) { return s.n === n; })) n = 'My shelf ' + (++q); ord.push({ n: n, k: [] }); shPref().order[t] = ord; savePref(); SH.open = ord.length - 1; shRender(); }
  function shArrange(on) {
    var t = SH.t; SH.arr = on ? t : null; shPop(null);
    if (!on) { // a shelf with nothing on it goes; what was kept for the ones after it moves up with them
      var o = shPref().order[t]; if (o) for (var i = o.length - 1; i > 0; i--) if (!o[i].k.length) { o.splice(i, 1); [].concat(Object.keys(shPref().dev).map(function (d) { return shPref().dev[d][t]; })).forEach(function (a) { if (a) ['w', 'h', 'pin', 'at'].forEach(function (f) { if (!a[f]) return; var b = {}; Object.keys(a[f]).forEach(function (x) { if (+x < i) b[x] = a[f][x]; else if (+x > i) b[x - 1] = a[f][x]; }); a[f] = b; }); }); }
      savePref(); SH.open = 0; SH.els.forEach(function (e) { if (e) e.remove(); }); SH.els = [];
    }
    shRender();
  }
  function shReset() { var t = SH.t, p = shPref(); delete p.order[t]; Object.keys(p.dev).forEach(function (d) { delete p.dev[d][t]; delete p.dev[d]['*']; }); savePref(); SH.open = 0; SH.arr = null; SH.els.forEach(function (e) { if (e) e.remove(); }); SH.els = []; shRender(); }
  function shMenu(b) {
    if (SH === PK) return pkMenu(b);
    popAt(b, '<div class="shmenu"><b>' + esc(SH.title) + '</b>' + (SH.help ? '<p>' + SH.help + '</p>' : '') + '<p>' + (SH.none ? '' : 'Hold a button to see its name. ') + (shOrder(SH.t).length > 1 ? 'Hold an arrow to look at its shelf. ' : '') + 'Move a shelf by its name (this one by its •••); pull its corner to resize it.</p></div>' +
      (SH.t === 'voice' ? '<button type="button" data-v="info">How voice notes work</button>' : '') + (SH.none ? '' : '<button type="button" data-v="arr">Arrange buttons</button>') + '<button type="button" data-v="reset">Reset these shelves</button><button type="button" data-v="side">Tools to the other side</button><button type="button" data-v="close">Close the shelves</button>', function (x) {
      var v = x.dataset.v; $('pop').classList.add('hidden');
      if (v === 'arr') shArrange(true); else if (v === 'reset') shReset(); else if (v === 'side') shSide(); else if (v === 'close') showOpts(false); else if (v === 'info') voiceSub('info');
    });
  }
  function shSide() { // the rail (and its shelves with it) to the other edge of the screen
    if ((PREF.tl || 'rail') === 'ws') { var it = mvItems().filter(function (x) { return x.k === 'wscol'; })[0]; if (it) { var r = it.m.getBoundingClientRect(), k = mvShare(it.m, r.left, r.top); mvSave(it, { x: (r.left + r.right) / 2 > innerWidth / 2 ? 0 : 1, y: k.y }); mvApply(); } }
    else setSide(!$('tools').classList.contains('left'));
    placeOpts();
  }
  // What a colour button changes, for the Colours card: where its colour comes from, and where a chosen one goes.
  function shTarget(k, b) {
    function dot(c) { var d = $('penOpts').querySelector('[data-shcol="' + k + '"] .shd'); if (d) { d.classList.toggle('none', !c); d.style.setProperty('--c', c === 'ink' ? 'var(--ink)' : c); } }
    if (k.indexOf('@v.') === 0) { var vk = k.slice(3), cur = b.dataset.cur || ''; return { k: k, grad: gradFor(k, 'card'), get: function () { return cur; }, set: function (c, done) { cur = c; dot(c); if (S.canvas) S.canvas.ink().vecSet(vk, c, 'card', done ? 'change' : 'input'); } }; }
    if (k === '@ab') return abTarget(); // (3.87)
    var o = k.slice(1); return { k: k, get: function () { return INKOPT[o].c; }, set: function (c, done) { INKOPT[o].c = c; dot(c); if (done) { applyInk(); savePref(); setTool(PREF.tool); } else inkSoon(); } };
  }
  function shSig(t, html) { // what the shelves would show (the headings and help texts aside)
    var v = S.vecSt || {}, c = S.curveSt || {}; return t + '|' + !!v.editing + !!v.build + !!c.editing + !!c.building + '|' + html.replace(/<div class="olabel">[^<]*<\/div>|<span class="where"[^>]*>.*?<\/span>/g, '');
  }
  function shScroll() { SH.scr = {}; SH.els.forEach(function (e, i) { if (e && e.isConnected) { var b = e.querySelector('.shbd'); if (b.scrollTop || b.scrollLeft) SH.scr[i] = b.scrollTop || b.scrollLeft; } }); } // where each shelf was scrolled to, before the card is made again
  // ---------- The shelves of what is picked (3.80) ----------
  // The selection bar's buttons (made in ink.js, which also does what they say) on shelves of the same kind: a slim row by
  // the picked thing, or a column beside the tools (its ••• menu). One arrangement for everything that can be picked
  // (PREF.shelf.order.pick); what doesn't apply to what is picked just isn't there.
  function pkSide() { var p = shPref().pick; return p && p[mvKey()] === 'rail' ? 'rail' : ''; }
  function pkTool() { return PREF.tool === 'lasso' && !S.cardAct && $('tools').classList.contains('opts') ? SHT.els[0] : null; } // Select's own primary shelf, if it shows
  function pkWays() { var e = $('tools').classList.contains('opts') && SHT.els[0]; if (!e || !e.isConnected || (!PK.ways && e === pkTool())) return null; var r = e.getBoundingClientRect(); return r.width ? r : null; }
  function pkFill(bar, parts, st) {
    shIn(PK, function () {
      if (SH.card !== bar) { SH.card = bar; SH.els = []; SH.arr = null; SH.key = ''; if (!bar._sh) { bar._sh = 1; shWire(bar, PK); } }
      var now = performance.now();
      if (SH.key !== st.key) { SH.key = st.key; if (!SH.arr && !(SH.acted && now - SH.acted < 500)) SH.open = 0; SH.pv = 0; } // something else is picked: the shelf that isn't pinned closes, but not when one of its buttons made the new thing (Combine shapes, Mask)
      if (SH.back) { SH.open = SH.back; SH.back = 0; }
      var d = document.createElement('div'); d.innerHTML = parts.join('');
      shScroll(); var g = shGather(d); SH.api = st.api; SH.map = g.map; SH.seq = g.seq; SH.help = ''; SH.none = false; SH.ready = {}; SH.title = 'Picked'; SH.done = st.warp ? ['act', 'Done', 'warp'] : null;
      if (g.map['@p.c']) g.map['@p.c'].dataset.cur = st.colour || 'ink';
      if (g.map['@p.c'] && st.fill != null) { // (3.85) paths and shapes: their fill has a button of its own in the row, beside the line's colour
        var fb = document.createElement('button'); fb.type = 'button'; fb.dataset.shcol = '@p.f'; fb.dataset.cur = st.fill; fb.setAttribute('aria-label', 'Fill colour'); fb.title = 'Opens the Colours card';
        g.map['@p.f'] = fb; g.seq.push('@p.f'); g.map['@p.c'].setAttribute('aria-label', 'Line colour');
      }
      SH.byRail = pkSide() === 'rail';
      if (SH.byRail && pkTool()) { var w = document.createElement('button'); w.type = 'button'; w.setAttribute('data-pkways', ''); w.setAttribute('aria-label', PK.ways ? 'Hide the ways to select' : 'Ways to select'); w.setAttribute('aria-pressed', String(!!PK.ways)); SH.map.pkways = w; SH.seq.unshift('pkways'); }
      bar.innerHTML = ''; SH.els = []; shRender(); shPopKeep();
    });
  }
  function pkOff(keep) { PK.back = keep ? PK.open : 0; /* Crop and choosing a mask's shape have a line of their own: the shelf that was open comes back after it */ document.documentElement.classList.remove('pk-rail'); PK.key = ''; PK.ways = false; PK.open = PK.pv = 0; PK.arr = null; PK.map = null; var o = document.querySelector('.shpop'); if (o && o._x === PK) o.remove(); }
  function pkSoon() { if (!PK.map || PK.soon) return; PK.soon = requestAnimationFrame(function () { PK.soon = 0; if (PK.map && PK.card.isConnected && !PK.card.classList.contains('hidden') && !PK.drag) PK.api.place(); }); } // the tool's shelves changed: the picked ones keep clear of them
  function pkTall(p) { p.classList.remove('shh'); p.querySelector('.shft').style.width = ''; }
  function pkRail() { // beside the tools: placed as a tool's shelves are, where Select's own shelf was
    if (!PK.byRail) { document.documentElement.classList.remove('pk-rail'); return false; }
    shIn(PK, function () { var k = SH.keep; SH.keep = null; shPlace(k); }); return true;
  }
  // The row by the picked thing: as few rows as fit between the tools and the edge, its arrows at the end.
  function pkFit(lw) {
    return shIn(PK, function () {
      var e = SH.els[0], it = SH.items[0], k = Math.max(1, it.length), ar = e.querySelectorAll('.shar > button:not(.shdn)').length, own = shGet('pick', 'w', 0), n = 1, r, fc;
      function wide(c) { r = Math.ceil(k / c); fc = Math.ceil(ar / r); return c * 44 + fc * 34 + 19; }
      if (own) n = Math.min(own, k); else for (var q = 1; q <= k; q++) { n = Math.ceil(k / q); if (wide(n) <= lw) break; }
      while (n > 1 && wide(n) > lw) n--;
      var flat = n > 2 || k <= 2 || (n === 2 && !own), sig = (flat ? 'f' : 'c') + n, bd = e.querySelector('.shbd'); wide(n);
      if (e._sig !== sig || e._it !== it) { e._sig = sig; e._it = it; shFill(bd, it, n, flat); }
      e.classList.toggle('shh', flat); e.classList.toggle('sh1', n === 1 && !flat); e.classList.remove('shr'); e.dataset.n = n; bd.style.maxHeight = ''; e.style.width = flat ? '' : n * 44 + 10 + 'px'; bd.style.width = flat ? n * 44 + 'px' : '';
      e.querySelector('.shft').style.width = flat ? fc * 34 + 9 + 'px' : ''; return e;
    });
  }
  // The other shelves: on the side of the row away from the picked thing, else where they hide least of it and of the tools.
  function pkRest(T, lane) {
    shIn(PK, function () {
      var t = 'pick', ord = shOrder(t), p = SH.els[0].getBoundingClientRect(), R = shRoom(), W = R.W, keep = SH.keep, up = p.top + p.height / 2 < (T.t + T.b) / 2, dir = up ? 'u' : 'd', hi = 8, lo = R.lo; SH.keep = null; SH.home = {};
      if (p.top < R.hi + 60) hi = 8;
      var obs = []; [].forEach.call(document.querySelectorAll('#topChrome .bar, #tabBar, #tools .tl-wstop, #tools:not(.hidden) .tool-row, #tools .tl-wscol, #tools .tl-wslayers, #tools.opts #penOpts .shelf, #menuFab, #viewCtl, .qn-modebtn, .qn-scrollbtn, .qn-spacebtn, .qn-tidybtn'), function (e) { var r = mvShown(e); if (r && r.width) obs.push(r); }); // (3.85) Free and Map too
      function cover(x, y, w, h, r, g) { g = g || 0; return Math.max(0, Math.min(x + w, r.right + g) - Math.max(x, r.left - g)) * Math.max(0, Math.min(y + h, r.bottom + g) - Math.max(y, r.top - g)); }
      var thing = { left: T.l, right: T.r, top: T.t - 4, bottom: T.b + 10 }, fx = function (x, w) { return Math.max(lane[0], Math.min(lane[1] - w, x)); };
      var mine = []; shShown(t).forEach(function (i) {
        var e = SH.els[i], at = shGet(t, 'at', i), n0 = Math.max(1, Math.min(shCols(t, i, ord[i], SH.items[i]), Math.floor((lane[1] - lane[0] - 10) / 44))), best = null, bs = Infinity, w, h0, typing = e.contains(document.activeElement) && +e.dataset.n; if (typing) n0 = typing; // (a number is being typed: its box must not be put in again)
        e.style.zIndex = i === (SH.pv || SH.open) ? 8 : '';
        if (at && at.x != null) { shSize(e, i, n0, lo - hi, keep, false); e.style.left = Math.round(6 + at.x * Math.max(0, W - 12 - e.offsetWidth)) + 'px'; e.style.top = Math.round(Math.max(8, Math.min(lo - e.offsetHeight, 8 + at.y * Math.max(0, R.H - 16 - e.offsetHeight)))) + 'px'; mine.push(e.getBoundingClientRect()); return; }
        for (var n = n0; n >= (typing ? n0 : Math.min(n0, 3)); n--) { // a narrower one is tried only where the full one would lie under a tool bar
          shSize(e, i, n, lo - hi, keep, false); w = e.offsetWidth; h0 = e.offsetHeight; var clear = false;
          var C = [], col = function (x, top, bottom, down, c, d) { var m = bottom - top; if (m < Math.min(h0, 120)) return; var h = Math.min(h0, m); C.push([x, down ? top : bottom - h, h, c, d]); };
          [fx(p.left, w), fx(p.right - w, w)].forEach(function (x, q) { [hi, R.hi].forEach(function (top) { col(x, top, p.top - 6, false, (up ? 0 : 500) + q * 40, 'u'); }); col(x, p.bottom + 6, lo, true, (up ? 500 : 0) + q * 40, 'd'); });
          if (p.right + 6 + w <= W - 6) { col(p.right + 6, Math.min(p.top, lo - Math.min(h0, lo - hi)), lo, true, 200, 'r'); col(p.right + 6, hi, p.bottom, false, 260, 'r'); }
          if (p.left - 6 - w >= 6) { col(p.left - 6 - w, Math.min(p.top, lo - Math.min(h0, lo - hi)), lo, true, 300, 'l'); col(p.left - 6 - w, hi, p.bottom, false, 340, 'l'); }
          col(fx(T.l, w), T.b + 16, lo, true, 700, 'd'); col(fx(T.l, w), hi, T.t - 40, false, 700, 'u');
          C.forEach(function (c) {
            var s = c[3] + (n0 - n) * 1500 + (h0 - c[2]) * w * 0.35 + cover(c[0], c[1], w, c[2], thing) * 1.5 + cover(c[0], c[1], w, c[2], p, 4) * 9, under = 0;
            mine.forEach(function (r) { s += cover(c[0], c[1], w, c[2], r) * 2; }); obs.forEach(function (r) { under += cover(c[0], c[1], w, c[2], r, 2); }); s += under * 30; // the bars lie over it: a button under one can't be tapped
            if (s < bs) { bs = s; best = c.concat(n); clear = !under; }
          });
          if (clear) break;
        }
        if (!best) best = [fx(p.left, w), Math.max(hi, Math.min(lo - h0, up ? p.top - 6 - h0 : p.bottom + 6)), h0, 0, dir, n + 1];
        shSize(e, i, best[5], best[2], keep, false);
        e.style.left = Math.round(best[0]) + 'px'; e.style.top = Math.round(best[1]) + 'px'; SH.home[i] = [Math.round(best[0]), Math.round(best[1])]; mine.push(e.getBoundingClientRect()); if (i === SH.open) dir = best[4];
      });
      SH.els[0].dataset.dir = dir;
    });
  }
  function pkTarget(k, b) { // what a colour button of the picked things changes, for the Colours card
    var cur = b.dataset.cur || '', vk = k === '@p.f' ? 'fc' : k.indexOf('@v.') === 0 ? k.slice(3) : '';
    return { k: 'pick:' + k, grad: k === '@p.c' ? null : gradFor(k, 'sel'), get: function () { return cur; }, set: function (c, done) {
      cur = c; var d = PK.card && PK.card.querySelector('[data-shcol="' + k + '"] .shd'); if (d) { d.classList.remove('none'); d.style.setProperty('--c', c === 'ink' ? 'var(--ink)' : c); }
      if (!PK.map) return; if (vk) PK.api.vec(vk, c, done ? 'change' : 'input'); else PK.api.paint(c, done);
    } };
  }
  function pkMenu(b) {
    var rail = pkSide() === 'rail';
    popAt(b, '<div class="shmenu"><b>What is picked</b><p>Hold a button to see its name. Hold an arrow to look at its shelf. Move a shelf by its name (this one by its •••); pull its corner to resize it.</p></div>' +
      '<button type="button" data-v="place">' + (rail ? 'Keep it by the picked thing' : 'Keep it beside the tools') + '</button>' + (!rail && shIn(PK, function () { return shGet('pick', 'at', 0); }) ? '<button type="button" data-v="free">Let it follow the picked thing again</button>' : '') +
      '<button type="button" data-v="arr">Arrange buttons</button><button type="button" data-v="reset">Reset these shelves</button>', function (x) {
      var v = x.dataset.v; $('pop').classList.add('hidden'); if (!PK.map) return;
      shIn(PK, function () {
        if (v === 'arr') shArrange(true);
        else if (v === 'free') { shSet('pick', 'at', 0, null); PK.api.fresh(); }
        else if (v === 'reset') { var p = shPref(); delete p.order.pick; Object.keys(p.dev).forEach(function (d) { delete p.dev[d].pick; }); savePref(); SH.open = 0; SH.arr = null; PK.api.refill(); PK.api.fresh(); }
        else if (v === 'place') { var q = shPref(); q.pick = q.pick || {}; if (rail) delete q.pick[mvKey()]; else q.pick[mvKey()] = 'rail'; shSet('pick', 'at', 0, null); PK.ways = false; PK.api.refill(); PK.api.fresh(); if (window.QNUsage) QNUsage.layout('shelf-pick', { to: rail ? 'thing' : 'rail' }); }
      });
    });
  }
  // ---------- Tool layouts (3.31): Rail, Wheel, Pucks, Pen first ----------
  // The same tools and settings cards, laid out four ways (Settings › Look › Tool layout), and each fitted to the
  // screen: phone upright / sideways, tablet upright / sideways, computer. Everything lives inside #tools, so the
  // rail's own click handling (tap a tool; tap it again for its card) works for every layout.
  var TL = { dev: '', els: [], radial: null, hold: null, wpos: null };
  function devClass() {
    var w = innerWidth, h = innerHeight, phone = Math.min(w, h) < 600;
    var desk = !phone && matchMedia('(hover: hover) and (pointer: fine)').matches;
    return phone ? (w > h ? 'phone-l' : 'phone-p') : desk ? 'desk' : (w > h ? 'tab-l' : 'tab-p');
  }
  // ---- Workspaces (3.40, #117): Write, Draw, Links, Board on the same page. Hand, Select and Layers are in every
  // workspace (and Colours in every tool's card); each workspace adds its own tools. "All tools" shows everything,
  // so no tool is ever out of reach. Only which tools show changes: the page, and what is on it, stays the same.
  var WS = { write: ['type', 'text'], draw: ['pen', 'vector', 'curve', 'erase', 'nudge', 'fill', 'guide'], board: ['paper', 'artboard', 'link', 'image'], talk: ['voice', 'transcribe'], all: null }; // (3.57) Transcribe in Talk // (3.55, #216/#217) Talk: Voice only; Board: Paper, Artboard, Connect, Image (Text, Pen, Erase in Write/Draw and All) // (3.54) Voice only in Talk, Artboard only in Board, Paper its own tool in Board // (3.53) Talk: voice notes // (3.52, #145) Artboard in Draw and Board // (3.41.1, #121/#123/#126/#127) tidied; Links folded into Board
  var WS_ORDER = ['write', 'draw', 'board', 'talk', 'all'], WS_NOCOL = { board: 1, talk: 1 }; // (3.55, #216/#217) no Colours button in Board and Talk (the Paper and Connect cards keep their colours)
  var WS_SHARED = ['hand', 'lasso', 'layers'], WS_NAMES = { all: 'All tools', write: 'Write', draw: 'Draw', links: 'Links', board: 'Board', talk: 'Talk' }, WS_SHORT = { all: 'All', write: 'W', draw: 'D', links: 'L', board: 'B', talk: 'T' };
  // (3.41.3, #129) Each workspace has its own little picture and colour on its button (and in its list)
  var WS_ICON = {
    write: '<path d="M4 6h16M4 11h16M4 16h10"/><path d="M15 19l1.2-3.6 3.3-3.3a1.3 1.3 0 011.8 1.8l-3.3 3.3z"/>',
    draw: '<path d="M12 3a9 9 0 100 18c1.5 0 2-1.2 1.4-2.2-.7-1.2.1-2.6 1.6-2.6H17a4 4 0 004-4c0-5-4-9.2-9-9.2z"/><circle cx="7.8" cy="11" r="1.1"/><circle cx="10.5" cy="7.3" r="1.1"/><circle cx="15" cy="7.8" r="1.1"/>',
    board: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/>',
    talk: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21"/>',
    all: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>'
  };
  function wsIcon(k, sz) { return '<svg viewBox="0 0 24 24" width="' + (sz || 20) + '" height="' + (sz || 20) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (WS_ICON[k] || '') + '</svg>'; }
  function wsCur() { return WS.hasOwnProperty(PREF.ws) ? PREF.ws : 'draw'; }
  function wsHas(k) { if (k === 'curve' && !PREF.curveRail) return false; var l = WS[wsCur()]; return !l || WS_SHARED.indexOf(k) > -1 || l.indexOf(k) > -1; } // (3.67) the Curve tool is in Vector unless Settings › Tools says otherwise
  function wsBtnHtml(id) { var w = wsCur(); return '<button type="button" class="tool tlb wsbtn"' + (id ? ' id="wsBtn"' : '') + ' data-wspick aria-label="Workspace: ' + WS_NAMES[w] + '" title="Workspace: ' + WS_NAMES[w] + '"><b>' + WS_SHORT[w] + '</b></button>'; }
  function applyWs() { // (3.41) only the Workspaces layout narrows the tools; every other layout shows them all
    var row = $('tools').querySelector('.tool-row'); if (!row) return;
    var old = $('wsBtn'); if (old) old.remove();
    var on = (PREF.tl || 'rail') === 'ws';
    [].forEach.call(row.querySelectorAll('button.tool'), function (b) { var k = b.dataset.tool || b.dataset.act; if (k) b.classList.toggle('ws-off', (on && !wsHas(k)) || (k === 'curve' && !PREF.curveRail)); });
  }
  function wsPick(btn) {
    var p0 = $('tools').querySelector('.tl-wspop'); if (p0) { p0.remove(); return; }
    var p = tlAdd(Object.keys(WS).map(function (k) { return '<button type="button" data-wsv="' + k + '" aria-pressed="' + (wsCur() === k) + '">' + WS_NAMES[k] + '</button>'; }).join(''), 'tl-wspop');
    var r = btn.getBoundingClientRect(), pw = p.offsetWidth, ph = p.offsetHeight;
    p.style.left = Math.round(r.left + r.width / 2 > innerWidth / 2 ? Math.max(8, r.left - pw - 8) : Math.min(innerWidth - pw - 8, r.right + 8)) + 'px';
    p.style.top = Math.round(Math.max(8, Math.min(innerHeight - ph - 8, r.top))) + 'px';
  }
  function wsSet(v) {
    PREF.ws = v; savePref(); if (window.QNUsage) QNUsage.ws(v);
    if (!wsHas(PREF.tool)) { var l = WS[v] || []; var t = l.filter(function (k) { return $('tools').querySelector('.tool-row [data-tool="' + k + '"]'); })[0] || 'hand'; setTool(t); }
    applyLayout(); toast(WS_NAMES[v] + (v === 'all' ? ': every tool' : ' workspace'), null, null, 1500);
  }
  function tlItems() { // the rail's buttons, in the user's order (those of the workspace in use)
    return [].slice.call($('tools').querySelectorAll('.tool-row > button.tool')).filter(function (b) { return (b.dataset.tool || b.dataset.act) && !b.classList.contains('ws-off'); }).map(function (b) {
      return { tool: b.dataset.tool, act: b.dataset.act, label: b.getAttribute('aria-label') || b.title || '', icon: (b.querySelector('svg') || {}).outerHTML || '' };
    });
  }
  function tlBtn(it, cls, style) {
    var attr = it.tool ? 'data-tool="' + it.tool + '" aria-pressed="' + (it.tool === PREF.tool) + '"' : 'data-act="' + it.act + '"';
    return '<button type="button" class="tlb ' + (cls || '') + '" ' + attr + ' aria-label="' + esc(it.label) + '" title="' + esc(it.label) + '" style="' + (style || '') + '">' + it.icon + '</button>';
  }
  function tlKey() { var t = PREF.tool; return INKOPT[t] && ('s' in INKOPT[t] || 'c' in INKOPT[t]) ? t : 'pen'; }
  function tlColour() { var k = tlKey(), c = INKOPT[k] && INKOPT[k].c; return !c || c === 'ink' ? 'var(--ink)' : c; }
  // (3.61, #240) Text boxes picked with Select: the colour chosen goes on their whole text too (the pen colour follows as before).
  function colourPicked(c) { try { var I = S.canvas && S.canvas.ink && S.canvas.ink(); if (I && I.recolourBoxes && hexOk(c)) return I.recolourBoxes(c); } catch (e) {} return false; }
  function setQuickColour(c) { colourPicked(c); var k = INKOPT[PREF.tool] && 'c' in INKOPT[PREF.tool] ? PREF.tool : 'pen'; INKOPT[k].c = c; noteColour(c); applyInk(); savePref(); setTool(PREF.tool); }
  function tlRange(k, f) { // what a puck or an arc changes, and its range
    if (f === 'o') return [0.05, 1];
    if (k === 'erase') return [4, 80];
    if (k === 'text') return [10, 160];
    return [1, SIZE_MAX()];
  }
  function tlSet(f, frac) {
    var k = tlKey(), r = tlRange(k, f), o = INKOPT[k]; if (!o) return;
    var v = r[0] + (r[1] - r[0]) * Math.max(0, Math.min(1, frac));
    if (k === 'text' && f === 's') o.fs = Math.round(v); else o[f] = f === 'o' ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10;
    applyInk(); savePref(); tlRefresh();
  }
  function tlGet(f) { var k = tlKey(), r = tlRange(k, f), o = INKOPT[k] || {}, v = k === 'text' && f === 's' ? o.fs : o[f]; if (v == null) v = f === 'o' ? 1 : r[0]; return (v - r[0]) / (r[1] - r[0]); }
  function tlClear() { TL.els.forEach(function (e) { e.remove(); }); TL.els = []; closeRadial(); }
  function tlAdd(html, cls) { var d = document.createElement('div'); d.className = 'tlx ' + cls; d.innerHTML = html; $('tools').appendChild(d); TL.els.push(d); return d; }
  function applyLayout() {
    var tl = PREF.tl || 'rail', dev = devClass(), r = document.documentElement;
    r.dataset.tl = tl; r.dataset.dev = dev; TL.dev = dev;
    tlClear(); applyWs();
    if (tl === 'wheel') buildWheel(); else if (tl === 'pucks') buildPucks(); else if (tl === 'pen1') buildPal(); else if (tl === 'ws') buildWs();
    if ($('tools').classList.contains('opts')) placeOpts();
    if (MV) { mvApply(); if ($('tools').classList.contains('opts') && mvItems().some(function (it) { return (it.k === 'bar' || it.k === 'wscol') && lies(mvShown(it.g)); })) placeOpts(); } // (3.51, #137) moved and resized bars; (3.97, #331) beside a lying one the shelf lies too
  }
  function tlRefresh() { // after a tool, colour or size change: the parts that show them
    var c = tlColour();
    Array.prototype.forEach.call($('tools').querySelectorAll('.tl-colour'), function (e) { e.style.background = c; });
    var w = $('tools').querySelector('.tl-wheel'); if (w) drawWheelArcs(w);
    var pk = $('tools').querySelector('.tl-sizepuck i'); if (pk) { var d = 8 + 26 * tlGet('s'); pk.style.width = pk.style.height = d + 'px'; pk.style.opacity = 0.25 + 0.75 * tlGet('o'); pk.style.background = c; }
    var cen = $('tools').querySelector('.tl-centre'), it = tlItems().filter(function (x) { return x.tool === PREF.tool; })[0];
    if (cen && it) cen.innerHTML = it.icon + '<span>' + esc(it.label.split(':')[0]) + '</span>';
  }
  // Where the settings card goes when it isn't beside the rail: next to what opened it, on the side with room,
  // tall and narrow on an upright phone, wide and short on a sideways one.
  function placeFloat(a) {
    var c = $('penOpts'), W = innerWidth, H = innerHeight, dev = TL.dev;
    var w = dev === 'phone-p' ? Math.min(250, W - 24) : dev === 'phone-l' ? Math.min(560, Math.round(W * 0.62)) : Math.min(340, W - 24);
    c.style.position = 'fixed'; c.style.width = w + 'px'; c.style.right = 'auto'; c.style.bottom = 'auto';
    var top, left, wide = a.width > W * 0.45 || lies(a), mx = (a.left + a.right) / 2;
    if (wide) { // a bar: below it, or above it when it sits low
      left = Math.max(8, Math.min(W - w - 8, mx - w / 2));
      if (a.top > H / 2) { c.style.top = 'auto'; c.style.bottom = (H - a.top + 8) + 'px'; c.style.maxHeight = (a.top - 70) + 'px'; c.style.left = left + 'px'; return; }
      top = a.bottom + 8;
    } else {
      left = mx > W / 2 ? a.left - w - 10 : a.right + 10;
      if (left < 8 || left + w > W - 8) left = mx > W / 2 ? 8 : W - w - 8; // no room beside it: the far side
      top = dev === 'phone-p' ? 64 : Math.max(dev === 'phone-l' ? 6 : 64, Math.min(a.top, H - 320));
    }
    c.style.left = Math.round(left) + 'px'; c.style.top = Math.round(top) + 'px'; c.style.maxHeight = Math.max(160, H - top - 10) + 'px';
  }
  // --- Workspaces (3.41, #117): the workspace buttons on the left edge with the workspace's tools above and below them,
  // always there; Layers alone on the right edge. (3.54) One button per workspace: tap one and it is on. Tap a tool
  // again: its sub-tools in a small panel that scrolls. ---
  function buildWs() { // (3.55, #215) the workspace buttons in a row at the top; the rail on the left holds just tools
    var items = tlItems().filter(function (x) { return x.act !== 'layers'; }), w = wsCur();
    tlAdd(WS_ORDER.map(function (k) { // (3.54) one button per workspace: one tap and it is on
      return '<button type="button" class="tlb wsb" data-ws="' + k + '" data-wsv="' + k + '" aria-pressed="' + (k === w) + '" aria-label="Workspace: ' + WS_NAMES[k] + '" title="Workspace: ' + WS_NAMES[k] + '">' + wsIcon(k, k === w ? 20 : 18) + '<small>' + esc(WS_NAMES[k].split(' ')[0]) + '</small></button>';
    }).join(''), 'tl-wstop').setAttribute('role', 'group');
    var h = items.map(function (it) { return tlBtn(it); }).join('') +
      (WS_NOCOL[w] ? '' : '<button type="button" class="tlb" data-colpop aria-label="Colours" title="Colours"><i class="tl-colour"></i></button>');
    tlAdd(h, 'tl-wscol anchor');
    tlAdd('<button type="button" class="tlb" data-act="layers" aria-label="Layers" title="Layers"><svg class="i"><use href="#i-layers"/></svg></button>', 'tl-wslayers');
    tlRefresh(); wsFitSoon();
    requestAnimationFrame(function () { if (S.canvas && S.canvas.clearTop) S.canvas.clearTop(); }); // (#272)
  }
  // (3.43, #170/#171/#137/#144) The workspace rail sits between the tabs and the quick choices / slider / menu
  // button under it, never over them; when there isn't room (a sideways phone) it scrolls instead of squashing.
  // (3.44.1, #173/#177/#184) 3.43 skipped the quick choices, the slider and the menu button altogether: they are
  // position:fixed, and a fixed element's offsetParent is always null, which the test "is it on screen" read as "no".
  // So the rail never made room for them. Now: real size on screen. If the rail fits whole above the panels, it stacks
  // above them as before. If it doesn't (the Curve panel is tall), the panels move to the right of the rail instead
  // (class ws-beside, var --ws-rr = the rail's right edge), so nothing overlaps and no tool needs scrolling to.
  function wsShown(e) { if (!e || e.classList.contains('hidden')) return null; var r = e.getBoundingClientRect(); return r.width && r.height ? r : null; }
  function wsFit() {
    var col = $('tools') && $('tools').querySelector('.tl-wscol'); if (!col) return;
    var root = document.documentElement, top = 8, panelTop = Infinity, fabTop = Infinity;
    ['topChrome', 'tabBar'].forEach(function (id) { var r = wsShown($(id)); if (r && r.left < 80) top = Math.max(top, r.bottom + 8); });
    var wt = $('tools').querySelector('.tl-wstop'); // (3.55, #215) the workspace row sits under the tabs; the rail starts under it
    if (wt) { if (!mvFree(wt)) wt.style.top = Math.round(top) + 'px'; var wr = wt.getBoundingClientRect(); if (lies(wr) && wr.left < 80 && wr.top < innerHeight / 2) top = Math.max(top, wr.bottom + 8); }
    ['toolQuick', 'penQuick'].forEach(function (id) { var r = !mvFree($(id)) && wsShown($(id)); if (r) panelTop = Math.min(panelTop, r.top); }); // (3.51, #137) a panel moved by hand is where the user put it
    var fr = wsShown($('menuFab')); if (fr) fabTop = fr.top;
    if (mvFree(col)) { col.style.maxHeight = ''; root.classList.remove('ws-beside'); var rr0 = col.getBoundingClientRect(); root.style.setProperty('--ws-rr', (lies(rr0) || rr0.left + rr0.width / 2 > innerWidth / 2 ? 0 : Math.round(rr0.right)) + 'px'); return; } // moved by hand: it stays there
    var need = col.scrollHeight, bot0 = Math.min(innerHeight - 8, fabTop - 8), stackBot = Math.min(bot0, panelTop - 8);
    var beside = root.classList.contains('vbar-on') || (panelTop < Infinity && stackBot - top < need); // it would have to scroll: put the panels beside it instead (always while the voice bar shows: 3.54)
    var bot = beside ? bot0 : stackBot;
    var room = Math.max(120, bot - top), h = Math.min(need, room);
    // (3.62, #241) The rail sits in the middle of the room it would have with no panel under it, and stays there when a tool's
    // quick panel (Text art, Pen) shows: it only goes up as far as the panel needs. Before, it centred itself in what was left
    // above the panel, so choosing Text art made it jump up.
    var at = top + Math.max(0, (Math.max(120, bot0 - top) - h) / 2);
    if (!beside && at + h > stackBot) at = Math.max(top, stackBot - h);
    col.style.transform = 'none'; col.style.maxHeight = room + 'px';
    col.style.top = Math.round(at) + 'px';
    root.classList.toggle('ws-beside', beside);
    var cr = col.getBoundingClientRect(); root.style.setProperty('--ws-rr', Math.round(cr.right) + 'px');
  }
  var wsFitT = 0; function wsFitSoon() { cancelAnimationFrame(wsFitT); wsFitT = requestAnimationFrame(wsFit); }
  $('editorView').addEventListener('animationend', function (e) { if (e.target === this && (PREF.tl || 'rail') === 'ws') wsFitSoon(); }); // (3.79.1) a note opens with a 180 ms rise: the rail and the workspace row were placed while it was still moving and sat 14–21 px too low until the first tool tap
  window.addEventListener('resize', function () { if ((PREF.tl || 'rail') === 'ws') wsFitSoon(); }); // (3.44.1) turning the tablet or the keyboard coming up
  if (window.MutationObserver) setTimeout(function () {
    var mo = new MutationObserver(function () { if ((PREF.tl || 'rail') === 'ws') wsFitSoon(); });
    ['toolQuick', 'penQuick', 'menuFab', 'tabBar'].forEach(function (id) { var e = $(id); if (e) mo.observe(e, { attributes: true, attributeFilter: ['class', 'style'], childList: id === 'toolQuick' || id === 'tabBar' }); });
  }, 0);
  // (3.54) The tap-to-cycle / hold-to-choose button and its list are gone: each workspace has its own button (buildWs).
  function tlAnchor() { var a = $('tools').querySelector('.tlx.anchor'); return a && a.getBoundingClientRect(); }

  // --- Wheel (like Concepts): tools round a ring, colours on the rim, size and opacity on two arcs ---
  function wheelSize() { return { 'phone-p': 214, 'phone-l': 196, 'tab-p': 280, 'tab-l': 280, 'desk': 270 }[TL.dev] || 260; }
  function wheelHome(D) { // where it sits first on each kind of screen (the thumb or the free hand)
    var W = innerWidth, H = innerHeight, m = 34 + D / 2, top = document.body.classList.contains('has-tabs') ? 150 : 110;
    if (TL.dev === 'phone-p' || TL.dev === 'tab-p') return [W - m + 8, H - m - 70];
    if (TL.dev === 'phone-l') return [W - m + 6, H / 2 + 10];
    return [W - m + 8, Math.max(top + D / 2 - 20, H / 2 + 20)]; // the right side, where the rail was
  }
  function buildWheel() {
    var D = wheelSize(), R = D / 2, items = tlItems(), n = items.length, bs = D < 240 ? 32 : 40, rt = R * 0.64;
    var saved = PREF.wheelAt && PREF.wheelAt[TL.dev], at = saved ? [saved[0] * innerWidth, saved[1] * innerHeight] : wheelHome(D);
    var h = '<svg class="tl-wsvg" width="' + (D + 70) + '" height="' + (D + 70) + '" viewBox="' + (-35) + ' ' + (-35) + ' ' + (D + 70) + ' ' + (D + 70) + '" aria-hidden="true">' +
      '<circle cx="' + R + '" cy="' + R + '" r="' + R + '" class="tl-disc"/><g class="tl-arcs"></g></svg>';
    items.forEach(function (it, i) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n, x = R + rt * Math.cos(a) - bs / 2 + 35, y = R + rt * Math.sin(a) - bs / 2 + 35;
      h += tlBtn(it, 'tl-ring', 'left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px;width:' + bs + 'px;height:' + bs + 'px');
    });
    SWATCH.slice(0, 12).forEach(function (c, i, all) {
      var a = -Math.PI / 2 + (i + 0.5) * 2 * Math.PI / all.length, rr = R - (D < 240 ? 9 : 11), s = D < 240 ? 14 : 17;
      h += '<button type="button" class="tl-sw" data-qc="' + c + '" aria-label="Colour ' + c + '" style="left:' + (R + rr * Math.cos(a) - s / 2 + 35).toFixed(1) + 'px;top:' + (R + rr * Math.sin(a) - s / 2 + 35).toFixed(1) + 'px;width:' + s + 'px;height:' + s + 'px;background:' + (c === 'ink' ? 'var(--ink)' : c) + '"></button>';
    });
    var cr = R * 0.38;
    h += '<button type="button" class="tl-centre" data-wc aria-label="This tool’s settings" title="Tap: this tool’s settings. Drag the ring to move the wheel." style="left:' + (R - cr + 35) + 'px;top:' + (R - cr + 35) + 'px;width:' + 2 * cr + 'px;height:' + 2 * cr + 'px"></button>';
    var w = tlAdd(h, 'tl-wheel anchor');
    w.style.width = w.style.height = (D + 70) + 'px';
    TL.wpos = at; placeWheel(w);
    tlRefresh();
    wheelDrag(w);
  }
  function placeWheel(w) {
    var D = wheelSize(), S = D + 70, W = innerWidth, H = innerHeight, x = Math.max(D / 2 - 20, Math.min(W - D / 2 + 20, TL.wpos[0])), y = Math.max(D / 2 + 30, Math.min(H - D / 2 + 20, TL.wpos[1]));
    TL.wpos = [x, y]; w.style.left = Math.round(x - S / 2) + 'px'; w.style.top = Math.round(y - S / 2) + 'px';
    drawWheelArcs(w);
  }
  function arcPath(cx, cy, r, a0, a1) { var x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0), x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1); return 'M' + x0.toFixed(1) + ' ' + y0.toFixed(1) + 'A' + r + ' ' + r + ' 0 0 1 ' + x1.toFixed(1) + ' ' + y1.toFixed(1); }
  function wheelArcs() { // the two arcs face the middle of the screen, where there is room
    var D = wheelSize(), R = D / 2, toMid = Math.atan2(innerHeight / 2 - TL.wpos[1], innerWidth / 2 - TL.wpos[0]);
    return [{ f: 's', label: 'Size', a0: toMid - 1.05, a1: toMid - 0.12 }, { f: 'o', label: 'Opacity', a0: toMid + 0.12, a1: toMid + 1.05 }].map(function (x) { x.r = R + 16; x.cx = R; x.cy = R; return x; });
  }
  function drawWheelArcs(w) {
    var g = w.querySelector('.tl-arcs'); if (!g) return;
    g.innerHTML = wheelArcs().map(function (x) {
      var v = tlGet(x.f), am = x.a0 + (x.a1 - x.a0) * v, kx = x.cx + x.r * Math.cos(am), ky = x.cy + x.r * Math.sin(am), lm = (x.a0 + x.a1) / 2;
      return '<path d="' + arcPath(x.cx, x.cy, x.r, x.a0, x.a1) + '" class="tl-track"/><path d="' + arcPath(x.cx, x.cy, x.r, x.a0, Math.max(x.a0 + 0.001, am)) + '" class="tl-fill"/>' +
        '<path d="' + arcPath(x.cx, x.cy, x.r, x.a0, x.a1) + '" class="tl-hit" data-arc="' + x.f + '"/>' +
        '<circle cx="' + kx.toFixed(1) + '" cy="' + ky.toFixed(1) + '" r="9" class="tl-knob"/>' +
        '<text x="' + (x.cx + (x.r + 20) * Math.cos(lm)).toFixed(1) + '" y="' + (x.cy + (x.r + 20) * Math.sin(lm) + 4).toFixed(1) + '" text-anchor="middle" class="tl-lab">' + x.label + '</text>';
    }).join('');
  }
  function wheelDrag(w) {
    var st = null;
    w.addEventListener('pointerdown', function (e) {
      var arc = e.target.closest && e.target.closest('[data-arc]');
      if (w.classList.contains('mini')) return;
      if (arc) { e.preventDefault(); st = { arc: arc.dataset.arc }; w.setPointerCapture(e.pointerId); return; }
      if (e.target.closest('button')) return;
      st = { x: e.clientX, y: e.clientY, at: TL.wpos.slice(), moved: false }; w.setPointerCapture(e.pointerId);
    });
    w.addEventListener('pointermove', function (e) {
      if (!st) return;
      if (st.arc) {
        var x = wheelArcs().filter(function (q) { return q.f === st.arc; })[0], r = w.getBoundingClientRect();
        var a = Math.atan2(e.clientY - (r.top + 35 + x.cy), e.clientX - (r.left + 35 + x.cx)), d = a - x.a0;
        while (d < -Math.PI) d += 2 * Math.PI; while (d > Math.PI) d -= 2 * Math.PI;
        tlSet(st.arc, d / (x.a1 - x.a0)); return;
      }
      var dx = e.clientX - st.x, dy = e.clientY - st.y;
      if (!st.moved && Math.hypot(dx, dy) < 6) return;
      st.moved = true; TL.wpos = [st.at[0] + dx, st.at[1] + dy]; placeWheel(w); if ($('tools').classList.contains('opts')) placeOpts();
    });
    function up() {
      if (st && st.moved) { PREF.wheelAt = PREF.wheelAt || {}; PREF.wheelAt[TL.dev] = [TL.wpos[0] / innerWidth, TL.wpos[1] / innerHeight]; savePref(); }
      if (st && st.arc) setTool(PREF.tool);
      st = null;
    }
    w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up);
  }

  // --- Pucks and corner menu (like Sketchbook) ---
  function buildPucks() {
    var dev = TL.dev;
    tlAdd('<button type="button" class="tl-puck tl-sizepuck" data-puck aria-label="Pen puck: drag up or down for size, sideways for opacity; tap for settings" title="Drag ↕ size · ↔ opacity · tap: settings"><i></i></button><span class="tl-bubble hidden"></span>', 'tl-pucks-l');
    tlAdd('<button type="button" class="tl-puck tl-colpuck" data-colpop aria-label="Colours" title="Colours"><i class="tl-colour"></i></button>', 'tl-pucks-r');
    if (dev !== 'phone-p') {
      var it = [['undo', '#i-undo', 'Undo'], ['opts', '#i-tools', 'This tool’s settings'], ['colpop', '', 'Colours'], ['act:layers', '#i-layers', 'Layers'], ['redo', '#i-redo', 'Redo']];
      var Rr = dev === 'phone-l' ? 92 : 118, s = dev === 'phone-l' ? 38 : 44, h = '';
      // A quarter disc in the corner with its five buttons on an arc.
      it.forEach(function (x, i) {
        var a = (i + 0.5) * (Math.PI / 2) / it.length, bx = Math.round(Rr * Math.cos(a) - s / 2), by = Math.round(Rr * Math.sin(a) - s / 2);
        var attr = x[0].indexOf('act:') === 0 ? 'data-act="' + x[0].slice(4) + '"' : x[0] === 'colpop' ? 'data-colpop' : 'data-cm="' + x[0] + '"';
        h += '<button type="button" class="tl-cm" ' + attr + ' aria-label="' + x[2] + '" title="' + x[2] + '" style="left:' + bx + 'px;bottom:' + by + 'px;width:' + s + 'px;height:' + s + 'px">' + (x[1] ? '<svg class="i"><use href="' + x[1] + '"/></svg>' : '<i class="tl-colour"></i>') + '</button>';
      });
      var cm = tlAdd(h, 'tl-corner'); cm.style.width = cm.style.height = (Rr + s / 2 + 14) + 'px';
    }
    tlRefresh();
    var pk = $('tools').querySelector('.tl-sizepuck'), bub = $('tools').querySelector('.tl-bubble'), ps = null;
    pk.addEventListener('pointerdown', function (e) { e.preventDefault(); pk.setPointerCapture(e.pointerId); ps = { x: e.clientX, y: e.clientY, s: tlGet('s'), o: tlGet('o'), moved: false, ax: null }; });
    pk.addEventListener('pointermove', function (e) {
      if (!ps) return; var dx = e.clientX - ps.x, dy = e.clientY - ps.y;
      if (!ps.moved && Math.hypot(dx, dy) < 6) return;
      ps.moved = true; if (!ps.ax) ps.ax = Math.abs(dy) >= Math.abs(dx) ? 's' : 'o';
      if (ps.ax === 's') tlSet('s', ps.s - dy / 220); else tlSet('o', ps.o + dx / 220);
      var k = tlKey(), o = INKOPT[k] || {};
      bub.classList.remove('hidden'); bub.textContent = ps.ax === 's' ? 'Size ' + (k === 'text' ? o.fs : o.s) : 'Opacity ' + Math.round((o.o == null ? 1 : o.o) * 100) + '%';
    });
    function pup() { if (ps && !ps.moved) showOpts(!$('tools').classList.contains('opts')); else if (ps) setTool(PREF.tool); ps = null; bub.classList.add('hidden'); }
    pk.addEventListener('pointerup', pup); pk.addEventListener('pointercancel', pup);
    pk.addEventListener('click', function (e) { e.stopPropagation(); }, true);
  }
  // (3.46, #190) The Colours card: a palette to choose (built in, or your own), the recent colours, the eyedropper.
  var HL_C = ['#fde68a', '#bbf7d0', '#bfdbfe', '#fbcfe8']; // the highlighters, first in the card for a highlight
  function colourPopKey() { return INKOPT[PREF.tool] && 'c' in INKOPT[PREF.tool] ? PREF.tool : 'pen'; }
  function myPalette() { var P = palState(); return P.mine.filter(function (m) { return m.id === P.sel; })[0] || null; }
  function fillColourPop(p) {
    var P = palState(), cur = cpCur(), mp = myPalette(), built = PALETTES.filter(function (x) { return x[0] === P.sel; })[0];
    if (!mp && !built) { P.sel = 'basic'; built = PALETTES[0]; }
    var edit = !!(S.palEdit && mp), list = mp ? mp.c : built[2], hl = !!(S.cpT && S.cpT.hl);
    if (hl) { cur = S.cpT.on(); if (!edit) list = list.filter(function (c) { return c !== 'ink'; }); } // (3.92.2) ink behind ink can't be read
    function sw(c, attr, cls) { return '<button type="button" class="tl-sw2' + (cls || '') + '" ' + attr + '="' + c + '" aria-pressed="' + (c === cur) + '" aria-label="' + (edit ? 'Remove colour ' : 'Colour ') + c + '" style="background:' + (c === 'ink' ? 'var(--ink)' : c) + '"></button>'; }
    var opts = PALETTES.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === P.sel ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') +
      (P.mine.length ? '<optgroup label="My palettes">' + P.mine.map(function (m) { return '<option value="' + esc(m.id) + '"' + (m.id === P.sel ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</optgroup>' : '') +
      '<option value="__new">New palette…</option>' + (mp ? '<option value="__edit">Rename or delete this palette…</option>' : '');
    // (3.57, #222) The ways of choosing any colour sit in the card itself (no More…): a colour wheel, a square with a
    // hue bar, or sliders, as small tabs; the colour and its hex code under them; the palette and Recent below.
    var view = CPV[P.view] ? P.view : 'wheel', hx = cpHex(cpCur());
    var h = (hl ? HL_C.map(function (c) { return sw(c, 'data-qc'); }).join('') + '<button type="button" class="tl-sw2 tl-hlnone" data-hlnone aria-label="No highlight" title="No highlight"></button><span class="tl-hlgap"></span>' : '') +
      (S.cpT && /^(words|cr:ink)$/.test(S.cpT.k) ? '<button type="button" class="tl-more tl-dfc" data-qc="ink" aria-pressed="' + (!cur || cur === 'ink') + '"><i></i>Default</button>' : '') + // (3.93.2, #325)
      '<div class="tl-cptabs" role="tablist">' + Object.keys(CPV).map(function (k) { return '<button type="button" role="tab" data-cpv="' + k + '" aria-selected="' + (k === view) + '">' + CPV[k] + '</button>'; }).join('') +
      (window.EyeDropper ? '<button type="button" class="tl-eye" data-eye aria-label="Pick a colour from the screen (eyedropper)" title="Pick a colour from the screen">' + icon('pipette') + '</button>' : '') + '</div>' +
      '<div class="tl-cp" data-cp="' + view + '">' + (view === 'sliders' ? cpSliders() : '<canvas class="tl-cpc" width="' + (view === 'wheel' ? 156 : 188) + '" height="' + (view === 'wheel' ? 156 : 128) + '"></canvas>' + (view === 'box' ? '<canvas class="tl-cph" width="188" height="16"></canvas>' : '')) + '</div>' +
      '<div class="tl-cprow"><span class="tl-cpnow" style="background:' + hx + '"></span><input class="tl-cphex" data-cphex value="' + hx + '" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Colour code"></div>' + (S.cpT && S.cpT.grad ? '<div class="tl-reclabel">Gradients</div>' + gradRow(S.cpT.grad.get()) : '') + // (3.87)
      '<div class="tl-palrow"><select class="tl-palsel" data-palsel aria-label="Palette">' + opts + '</select></div>';
    h += list.map(function (c) { return edit ? sw(c, 'data-pdel', ' del') : sw(c, 'data-qc'); }).join('');
    if (mp) {
      if (!list.length) h += '<div class="tl-palhint">Choose a colour above (or with the eyedropper), then add it here.</div>';
      h += '<button type="button" class="tl-more" data-padd' + (hexOk(cur) && list.indexOf(String(cur).toLowerCase()) < 0 && list.length < 40 ? '' : ' disabled') + '>+ Add this colour</button>' +
        (list.length ? '<button type="button" class="tl-more" data-pedit>' + (edit ? 'Done' : 'Remove…') + '</button>' : '');
    }
    if (hl) { // (3.92.2) My colours, the same ones as for cards and paper (hold one to remove it)
      var mine = cardMine();
      h += '<div class="tl-reclabel">My colours</div>' + mine.map(function (c) { return sw(c, 'data-myc="' + c + '" data-qc'); }).join('') +
        '<button type="button" class="tl-more" data-mycadd' + (hexOk(cur) && mine.indexOf(cur.toLowerCase()) < 0 && mine.length < 40 ? '' : ' disabled') + '>+ Keep this colour</button>';
    }
    if (P.rec.length) h += '<div class="tl-reclabel">Recent</div>' + P.rec.map(function (c) { return sw(c, 'data-qc'); }).join('');
    p.innerHTML = h;
    cpDraw(p);
    var low = innerHeight - shKb() - 12; if (p.style.top && p.offsetTop + p.offsetHeight > low) p.style.top = Math.max(8, low - p.offsetHeight) + 'px'; // (3.92.2) it grew (a new recent colour): still all on the screen
  }
  // ---- (3.57, #222) The colour pickers: hue, saturation and brightness (HSV), drawn on small canvases ----
  var CPV = { wheel: 'Wheel', box: 'Square', sliders: 'Sliders' };
  function cpHex(c) { return hexOk(c) ? c.toLowerCase() : c === 'ink' ? (document.documentElement.dataset.shade === 'grey' ? '#eeeeee' : '#222222') : '#222222'; }
  function hex2hsv(hx) {
    var r = parseInt(hx.slice(1, 3), 16) / 255, g = parseInt(hx.slice(3, 5), 16) / 255, b = parseInt(hx.slice(5, 7), 16) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, mx ? d / mx : 0, mx];
  }
  function hsv2hex(h, s, v) {
    var f = function (n) { var k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
    return '#' + [f(5), f(3), f(1)].map(function (x) { return ('0' + Math.round(x * 255).toString(16)).slice(-2); }).join('');
  }
  function cpHsv() { // the colour being chosen (kept while dragging, so the hue doesn't jump on greys)
    var hx = cpHex(cpCur());
    if (!S.cp || S.cp.hx !== hx && S.cp.from !== hx) S.cp = { hx: hx, hsv: hex2hsv(hx) }; // from: what it was before the pick reached its target
    return S.cp.hsv;
  }
  function cpSliders() {
    var v = cpHsv(), row = function (k, label, max, val, bg) { return '<label class="tl-cpsl"><span>' + label + '</span><input type="range" data-cps="' + k + '" min="0" max="' + max + '" value="' + Math.round(val) + '" style="background:' + bg + '"><b>' + Math.round(val) + '</b></label>'; };
    return row(0, 'Hue', 360, v[0], 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)') +
      row(1, 'Strength', 100, v[1] * 100, 'linear-gradient(90deg,' + hsv2hex(v[0], 0, v[2]) + ',' + hsv2hex(v[0], 1, v[2]) + ')') +
      row(2, 'Brightness', 100, v[2] * 100, 'linear-gradient(90deg,#000,' + hsv2hex(v[0], v[1], 1) + ')');
  }
  function cpDraw(p) {
    var cv = p.querySelector('.tl-cpc'); if (!cv) return;
    var v = cpHsv(), x = cv.getContext('2d'), W = cv.width, H = cv.height, wheel = p.querySelector('[data-cp=wheel]');
    x.clearRect(0, 0, W, H);
    var sq = wheel ? cpSq(W) : [0, 0, W, H];
    var g1 = x.createLinearGradient(sq[0], 0, sq[0] + sq[2], 0); g1.addColorStop(0, '#fff'); g1.addColorStop(1, hsv2hex(v[0], 1, 1));
    x.fillStyle = g1; x.fillRect(sq[0], sq[1], sq[2], sq[3]);
    var g2 = x.createLinearGradient(0, sq[1], 0, sq[1] + sq[3]); g2.addColorStop(0, 'rgba(0,0,0,0)'); g2.addColorStop(1, '#000');
    x.fillStyle = g2; x.fillRect(sq[0], sq[1], sq[2], sq[3]);
    function ring(cx, cy) { x.lineWidth = 2; x.strokeStyle = '#fff'; x.beginPath(); x.arc(cx, cy, 6, 0, 7); x.stroke(); x.lineWidth = 1; x.strokeStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.arc(cx, cy, 7.5, 0, 7); x.stroke(); }
    if (wheel) {
      var c = W / 2, ro = c - 2, ri = ro - 16;
      if (x.createConicGradient) { var cg = x.createConicGradient(-Math.PI / 2, c, c); for (var i = 0; i <= 6; i++) cg.addColorStop(i / 6, hsv2hex(i * 60, 1, 1)); x.fillStyle = cg; }
      else x.fillStyle = '#888';
      x.beginPath(); x.arc(c, c, ro, 0, 7); x.arc(c, c, ri, 7, 0, true); x.fill('evenodd');
      var a = v[0] / 180 * Math.PI - Math.PI / 2; ring(c + Math.cos(a) * (ro + ri) / 2, c + Math.sin(a) * (ro + ri) / 2);
    }
    ring(sq[0] + v[1] * sq[2], sq[1] + (1 - v[2]) * sq[3]);
    var hb = p.querySelector('.tl-cph');
    if (hb) { var y = hb.getContext('2d'), gh = y.createLinearGradient(0, 0, hb.width, 0); for (var j = 0; j <= 6; j++) gh.addColorStop(j / 6, hsv2hex(j * 60, 1, 1)); y.fillStyle = gh; y.fillRect(0, 0, hb.width, hb.height);
      var hx0 = v[0] / 360 * hb.width; y.strokeStyle = '#fff'; y.lineWidth = 3; y.strokeRect(hx0 - 3, 1, 6, hb.height - 2); y.strokeStyle = 'rgba(0,0,0,.6)'; y.lineWidth = 1; y.strokeRect(hx0 - 4.5, 0.5, 9, hb.height - 1); }
  }
  function cpSq(W) { var ri = W / 2 - 18, s0 = Math.floor(ri * Math.SQRT2) - 6; return [Math.round(W / 2 - s0 / 2), Math.round(W / 2 - s0 / 2), s0, s0]; }
  function cpSet(p, hsv, done) { // a colour chosen in a picker: the tool follows at once (one frame at a time); kept when the finger lifts
    var k = colourPopKey(), hx = hsv2hex(hsv[0], hsv[1], hsv[2]);
    S.cp = { hx: hx, hsv: hsv, from: S.cpT ? cpHex(cpCur()) : hx }; if (!S.cpT) INKOPT[k].c = hx;
    var now = p.querySelector('.tl-cpnow'); if (now) now.style.background = hx;
    var hi = p.querySelector('[data-cphex]'); if (hi && document.activeElement !== hi) hi.value = hx;
    cpDraw(p);
    if (S.cpT) { if (done) { S.cpT.set(hx, true); noteColour(hx); savePref(); fillColourPop(p); } else if (!S.cpRaf) S.cpRaf = requestAnimationFrame(function () { S.cpRaf = 0; if (S.cpT && S.cp) S.cpT.set(S.cp.hx, false); }); return; }
    if (!S.cpRaf) S.cpRaf = requestAnimationFrame(function () { S.cpRaf = 0; applyInk(); if (typeof tlRefresh === 'function') tlRefresh(); });
    if (done) { colourPicked(hx); noteColour(hx); savePref(); var keep = p.querySelector('[data-cp]').dataset.cp; fillColourPop(p); if (keep === 'sliders') { /* rebuilt with the new gradients */ } }
  }
  function cpWire(p) {
    var drag = null;
    p.addEventListener('pointerdown', function (e) {
      var cv = e.target.closest('.tl-cpc, .tl-cph'); if (!cv) return;
      e.preventDefault(); e.stopPropagation();
      var wheel = !!p.querySelector('[data-cp=wheel]'), r = cv.getBoundingClientRect(), k = cv.width / r.width, px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k;
      var what = cv.classList.contains('tl-cph') ? 'hue' : 'sv';
      if (wheel) { var c = cv.width / 2, d = Math.hypot(px - c, py - c), sq = cpSq(cv.width); if (d > c - 20 && d <= c + 2) what = 'ring'; else if (px < sq[0] - 4 || px > sq[0] + sq[2] + 4 || py < sq[1] - 4 || py > sq[1] + sq[3] + 4) return; }
      drag = { cv: cv, what: what, id: e.pointerId, wheel: wheel };
      try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      move(e);
    });
    function move(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var cv = drag.cv, r = cv.getBoundingClientRect(), k = cv.width / r.width, px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k, v = cpHsv().slice();
      if (drag.what === 'hue') v[0] = Math.max(0, Math.min(359.9, px / cv.width * 360));
      else if (drag.what === 'ring') { var c = cv.width / 2; v[0] = (Math.atan2(py - c, px - c) * 180 / Math.PI + 90 + 360) % 360; }
      else { var sq = drag.wheel ? cpSq(cv.width) : [0, 0, cv.width, cv.height]; v[1] = Math.max(0, Math.min(1, (px - sq[0]) / sq[2])); v[2] = Math.max(0, Math.min(1, 1 - (py - sq[1]) / sq[3])); }
      cpSet(p, v, false);
    }
    p.addEventListener('pointermove', move);
    function up(e) { if (!drag || e.pointerId !== drag.id) return; drag = null; cpSet(p, cpHsv(), true); }
    p.addEventListener('pointerup', up); p.addEventListener('pointercancel', up);
    p.addEventListener('input', function (e) {
      var sl = e.target.closest('[data-cps]'); if (!sl) return;
      var v = cpHsv().slice(), i = +sl.dataset.cps; v[i] = i ? +sl.value / 100 : Math.min(359.9, +sl.value);
      var b = sl.parentNode.querySelector('b'); if (b) b.textContent = sl.value;
      cpSet(p, v, false);
    });
    p.addEventListener('change', function (e) {
      if (e.target.closest('[data-cps]')) { cpSet(p, cpHsv(), true); return; }
      if (e.target.hasAttribute('data-cphex')) { var t = e.target.value.trim().toLowerCase(); if (!/^#/.test(t)) t = '#' + t; if (/^#[0-9a-f]{3}$/.test(t)) t = '#' + t[1] + t[1] + t[2] + t[2] + t[3] + t[3]; if (hexOk(t)) { S.cp = null; cpSet(p, hex2hsv(t), true); } else e.target.value = cpHex(cpCur()); }
    });
  }
  function paletteSheet(mp, made) {
    var P = palState();
    function refresh() { var pp = document.querySelector('.tl-colpop'); if (pp) fillColourPop(pp); }
    openSheet('<form><h2>' + (mp ? 'Rename palette' : 'New palette') + '</h2><p>A palette is a row of colours you choose. It stays on this device.</p>' +
      '<input type="text" name="pn" value="' + esc(mp ? mp.name : '') + '" maxlength="30" autocapitalize="sentences" placeholder="Palette name" required autofocus><div class="err"></div>' +
      '<div class="row"><button class="primary" type="submit">' + (mp ? 'Save' : 'Create') + '</button>' + (mp ? '<button type="button" data-act="pdel">Delete palette</button>' : '') + '<button type="button" data-act="close">Cancel</button></div></form>',
      function (act) { if (act === 'pdel' && mp) { P.mine = P.mine.filter(function (m) { return m !== mp; }); if (P.sel === mp.id) P.sel = 'basic'; S.palEdit = false; savePref(); closeSheet(); refresh(); } },
      function (e) {
        var nm = e.target.pn.value.trim().replace(/\s+/g, ' ');
        if (!nm) return sheetError('Type a name.');
        if (mp) mp.name = nm; else { var np = { id: 'u' + Date.now().toString(36), name: nm, c: [] }; P.mine.push(np); if (!made) P.sel = np.id; S.palEdit = false; }
        savePref(); closeSheet(); if (made) made(np); refresh();
      });
  }
  // ---- (3.87) Gradients you keep: PREF.grads [{ id, g }], on this device like the palettes; under Fill on the shelves, in the Colours card ----
  function gradAll() {
    if (!Array.isArray(PREF.grads)) PREF.grads = [['g1', 60, '#f7d07a', '#e0763b'], ['g2', 90, '#9ed0e6', '#2b6cb0'], ['g3', 60, '#f0a08a', '#c4452b']].map(function (q) { return { id: q[0], g: { k: 'l', s: [[0, q[2]], [1, q[3]]], a: q[1] } }; });
    return PREF.grads = PREF.grads.filter(function (x) { return x && x.id && window.QNInk.grOk(x.g); });
  }
  function gradSame(a, b) { return !!a && !!b && JSON.stringify([a.k, a.s, a.k === 'l' ? +a.a || 0 : 0]) === JSON.stringify([b.k, b.s, b.k === 'l' ? +b.a || 0 : 0]); }
  function gradRow(cur) { // g: the gradient in hand (marked; the + keeps it when it is a new one)
    var L = gradAll(), have = L.some(function (x) { return gradSame(x.g, cur); });
    return L.map(function (x) { return '<button type="button" class="ochip grd" data-gr="' + esc(x.id) + '" aria-pressed="' + gradSame(x.g, cur) + '" aria-label="Gradient (hold: remove)"><i style="background:' + esc(window.QNInk.grCss(x.g)) + '"></i></button>'; }).join('') +
      (cur && !have ? '<button type="button" class="ochip" data-gradd title="Keep this gradient">+ Keep</button>' : '');
  }
  function gradKeep(g) { if (!g) return; var L = gradAll(); if (L.length >= 30) return toast('30 gradients is the most there can be. Hold one to remove it.'); L.push({ id: 'g' + Date.now().toString(36), g: g }); savePref(); if (window.QNUsage) QNUsage.layout('gradient:keep', {}); }
  function gradTap(b, w) { // a kept gradient, or +, on a shelf (w: 'sel' what is picked, 'card' the Vector tool)
    if (!S.canvas) return; var I = S.canvas.ink();
    if (b.dataset.gr) { var x = gradAll().filter(function (q) { return q.id === b.dataset.gr; })[0]; if (x) I.vecSet('fgu', x.g, w, 'change'); return; }
    gradKeep(I.gradOf(w)); gradShow();
  }
  function gradShow() { if (PK.map) PK.api.refill(); if (PREF.tool === 'vector' && $('tools').classList.contains('opts')) setTool('vector'); var p = document.querySelector('.tl-colpop'); if (p) fillColourPop(p); }
  function gradFor(k, w) { // in the Colours card: the gradients for this colour, if it can be one
    var st = /^@v\.(c|sg)/.test(k), f = k === '@p.f' || /^@v\.f/.test(k); if (!st && !f) return null;
    return { get: function () { return S.canvas ? S.canvas.ink().gradOf(w, st) : null; }, set: function (g) { if (S.canvas) S.canvas.ink().vecSet(st ? 'sgu' : 'fgu', g, w, 'change'); } };
  }
  (function () { // hold a kept gradient (or right click it): remove it; lifting then does nothing
    var t = 0, at = null, fired = false, on = function (e) { return e.target.closest && !e.target.closest('.shelf.edit, .edit .shelf') ? e.target.closest('[data-gr], [data-myc]') : null; };
    function ask(b) {
      if (b.dataset.myc) { popAt(b, '<div class="shmenu"><b>My colours</b></div><button type="button" data-v="rm">Remove it</button>', function (x) { if (x.dataset.v !== 'rm') return; $('pop').classList.add('hidden'); cardMineGone(b.dataset.myc); }); return; } // (3.92, #306)
      var id = b.dataset.gr; popAt(b, '<div class="shmenu"><b>Gradient</b></div><button type="button" data-v="rm">Remove it</button>', function (x) {
        if (x.dataset.v !== 'rm') return; $('pop').classList.add('hidden'); var L = gradAll(), i = L.findIndex(function (q) { return q.id === id; }); if (i < 0) return; var was = L[i]; L.splice(i, 1); savePref(); gradShow();
        toast('Gradient removed', 'Undo', function () { gradAll().splice(i, 0, was); savePref(); gradShow(); }, 7000);
      });
    }
    document.addEventListener('pointerdown', function (e) { fired = false; clearTimeout(t); var b = on(e); if (!b || e.button) return; at = [e.clientX, e.clientY]; t = setTimeout(function () { fired = true; ask(b); }, 450); }, true);
    document.addEventListener('pointermove', function (e) { if (at && Math.hypot(e.clientX - at[0], e.clientY - at[1]) > 9) clearTimeout(t); }, true);
    ['pointerup', 'pointercancel'].forEach(function (k) { document.addEventListener(k, function () { clearTimeout(t); at = null; if (fired) setTimeout(function () { fired = false; }, 60); }, true); });
    document.addEventListener('click', function (e) { if (fired) { fired = false; e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener('contextmenu', function (e) { var b = on(e); if (!b) return; e.preventDefault(); e.stopPropagation(); if (!fired && e.pointerType === 'mouse') ask(b); }, true);
  })();
  // (3.79) T: what the colour is for, when it isn't the tool in hand's own: { k, get(), set(colour, done) } (a shelf's colour
  // button, a path's stroke or fill, the page, the words picked). Without T it works as before.
  function cpCur() { return S.cpT ? S.cpT.get() : INKOPT[colourPopKey()].c; }
  // (3.97.2) Grey look has light ink: on a highlight where dark words read better, they are dark. Any colour can be a
  // highlight, so the rule is made when a colour is first seen, wherever it is shown (a text box, a card in Nest, the map).
  var hlSeen = {}, hlCss = null;
  function hlLum(c) { // how light a colour is, 0 to 1; -1: not known
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c), v;
    if (m) { var h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1]; v = [0, 2, 4].map(function (i) { return parseInt(h.substr(i, 2), 16); }); }
    else { m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(c); if (!m) return -1; v = [+m[1], +m[2], +m[3]]; }
    v = v.map(function (x) { x /= 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }
  function hlInk(e) {
    if (e.animationName !== 'qn-hl') return; var c = e.target.getAttribute('data-color'); if (!c || hlSeen[c]) return; hlSeen[c] = 1;
    if (hlLum(c) < 0.2) return; // (from here up #1b1b1f reads better than the grey look's light ink)
    if (!hlCss) hlCss = document.head.appendChild(document.createElement('style'));
    var q = ':root[data-shade=grey] mark[data-color="' + c.replace(/["\\]/g, '\\$&') + '"]';
    hlCss.sheet.insertRule(q + ' { color: #1b1b1f !important; }', hlCss.sheet.cssRules.length);
    hlCss.sheet.insertRule(':root[data-shade=grey] span[style*="color"] mark[data-color="' + c.replace(/["\\]/g, '\\$&') + '"] { color: inherit !important; }', hlCss.sheet.cssRules.length);
  }
  document.addEventListener('animationstart', hlInk);
  function hlTarget(cur, set) { // (3.92.2) the colour of a highlight; '' takes it off
    var c = cur || '';
    return { k: 'hl', hl: true, on: function () { return c; }, get: function () { return c || HL_C[0]; }, set: function (x, done) { if (!done || x === 'ink') return; c = x; set(x); } };
  }
  function colourPop(anchor, T) {
    var old = document.querySelector('.tl-colpop'), kk = T ? T.k : ''; if (old) { old.remove(); if (old._k === kk) return; }
    if (T) { $('pop').classList.add('hidden'); if (!$('layersPanel').classList.contains('hidden')) { $('layersPanel').classList.add('hidden'); layersBtn(); } } else oneCard('col'); S.palEdit = false;
    var p = tlAdd('', 'tl-colpop'); S.cp = null; S.cpT = T || null; p._k = kk; if (T) p.classList.add('for'); if (document.body.classList.contains('lin-on') || getComputedStyle($('tools')).display === 'none' || T && /^(words|hl|tab|hr|lnk)$/.test(T.k) && !anchor.closest('#tools')) document.body.appendChild(p); fillColourPop(p); cpWire(p); // (3.91.1, #306) Nest hides #tools; (3.92.2) so does a hidden palette
    p.addEventListener('change', function (e) {
      if (!e.target.hasAttribute('data-palsel')) return;
      var v = e.target.value, P = palState(), mp = myPalette();
      if (v === '__new' || v === '__edit') { fillColourPop(p); return paletteSheet(v === '__edit' ? mp : null); }
      P.sel = v; S.palEdit = false; savePref(); fillColourPop(p);
    });
    p.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (b && b.hasAttribute('data-qc') && S.cpT) { e.stopPropagation(); S.cpT.set(b.dataset.qc, true); noteColour(b.dataset.qc); savePref(); p.remove(); return; } // (3.79)
      if (!b || b.hasAttribute('data-qc') || b.hasAttribute('data-wc')) return; // those two go on to the tools' own handler
      e.stopPropagation();
      if (b.dataset.gr && S.cpT && S.cpT.grad) { var gq = gradAll().filter(function (q) { return q.id === b.dataset.gr; })[0]; if (gq) S.cpT.grad.set(JSON.parse(JSON.stringify(gq.g))); p.remove(); return; } // (3.87)
      if (b.hasAttribute('data-gradd') && S.cpT && S.cpT.grad) { gradKeep(S.cpT.grad.get()); gradShow(); return; }
      var mp = myPalette();
      if (b.dataset.cpv) { palState().view = b.dataset.cpv; savePref(); fillColourPop(p); return; }
      if (b.hasAttribute('data-hlnone') && S.cpT) { S.cpT.set('', true); p.remove(); return; } // (3.92.2)
      if (b.hasAttribute('data-mycadd') && S.cpT) { var mc = String(S.cpT.on()).toLowerCase(), ml = cardMine(); if (hexOk(mc) && ml.indexOf(mc) < 0 && ml.length < 40) { ml.push(mc); savePref(); cardShow(); } fillColourPop(p); return; }
      if (b.hasAttribute('data-eye')) { eyedrop(function (c) { if (S.cpT) { S.cpT.set(c, true); noteColour(c); savePref(); fillColourPop(p); return; } setQuickColour(c); var a = $('tools').querySelector('[data-colpop]'); if (a && !document.querySelector('.tl-colpop')) colourPop(a); }); return; }
      if (b.hasAttribute('data-padd') && mp) { var cc = String(cpCur()).toLowerCase(); if (hexOk(cc) && mp.c.indexOf(cc) < 0 && mp.c.length < 40) { mp.c.push(cc); savePref(); } fillColourPop(p); return; }
      if (b.hasAttribute('data-pedit')) { S.palEdit = !S.palEdit; fillColourPop(p); return; }
      if (b.hasAttribute('data-pdel') && mp) { mp.c = mp.c.filter(function (x) { return x !== b.dataset.pdel; }); if (!mp.c.length) S.palEdit = false; savePref(); fillColourPop(p); }
    });
    var a = anchor.getBoundingClientRect(), W = innerWidth, pw = Math.min(216, W - 16); // (3.57, #222) smaller
    p.style.width = pw + 'px';
    p.style.left = Math.round(a.left + a.width / 2 > W / 2 ? Math.max(8, a.left - pw - 10) : Math.min(W - pw - 8, a.right + 10)) + 'px';
    var kb = shKb(), vis = innerHeight - kb - 12; // (3.79) above the keyboard, and never taller than what shows
    p.style.maxHeight = Math.max(160, vis - 8) + 'px'; p.style.overflowY = 'auto';
    p.style.top = Math.round(Math.max(Math.min(60, vis - p.offsetHeight), Math.min(vis - p.offsetHeight, a.top - 40), 8)) + 'px';
    var fb = anchor.closest('.mv-on, .shlie'), fr = fb && fb.getBoundingClientRect(); if (lies(fr) && !kb) { // (3.97, #331) above (or below) a lying bar, never over it
      var up = fr.top > innerHeight / 2; p.style.maxHeight = Math.round(Math.max(160, up ? fr.top - 16 : innerHeight - fr.bottom - 16)) + 'px'; p.style.left = Math.round(Math.max(8, Math.min(W - pw - 8, a.left + a.width / 2 - pw / 2))) + 'px'; p.style.top = Math.round(up ? Math.max(8, fr.top - 8 - p.offsetHeight) : fr.bottom + 8) + 'px';
    }
    if (anchor.closest('.sheet-back, .sheet, #sheet')) { document.body.appendChild(p); p.style.zIndex = 70; } // over the sheet it was opened from
    if (T) setTimeout(function () { // a tap anywhere else puts it away
      document.addEventListener('pointerdown', function out(e) { if (!p.isConnected) return document.removeEventListener('pointerdown', out, true); if (p.contains(e.target) || anchor.contains(e.target) || e.target.closest('.sheet form, #pop')) return; document.removeEventListener('pointerdown', out, true); p.remove(); }, true);
    }, 0);
    if (kb || S.typing) p.addEventListener('pointerdown', function (e) { if (e.target.closest('button')) e.preventDefault(); }); // words being coloured: the keyboard stays
  }

  // --- Pen first: a small palette of the last tools, and the tools come to your finger ---
  function recentTools() {
    var r = (PREF.recent || ['pen', 'erase', 'lasso', 'hand']).filter(function (t) { return $('tools').querySelector('.tool-row [data-tool="' + t + '"]'); });
    return r.slice(0, TL.dev === 'phone-l' ? 3 : 4);
  }
  function buildPal() {
    // (3.40, #109/#110/#116) No copies of tools that are in the rings: one button with the tool in use opens all the
    // tools (a tap, no holding), then Colours and Layers.
    var all = tlItems(), cur = all.filter(function (x) { return x.tool && x.tool === PREF.tool; })[0] || all.filter(function (x) { return x.tool === 'pen'; })[0] || all[0];
    var h = '<button type="button" class="tlb" data-radial aria-pressed="true" aria-label="All tools (in use: ' + esc(cur ? cur.label : '') + ')" title="All tools">' + (cur ? cur.icon : '') + '</button>' +
      '<button type="button" class="tlb" data-colpop aria-label="Colours" title="Colours"><i class="tl-colour"></i></button>' +
      '<button type="button" class="tlb" data-act="layers" aria-label="Layers" title="Layers"><svg class="i"><use href="#i-layers"/></svg></button>';
    tlAdd(h, 'tl-pal anchor'); tlRefresh();
  }
  // (3.40, C) The option buttons of the tool in use, taken from its settings card (so they work exactly as there):
  // kinds, colours, modes, guides, patterns, own tips. Everything else stays in the card (the middle button).
  function optButtons() {
    var sel = 'button[data-brush],button[data-sw],button[data-m],button[data-set],button[data-guide],button[data-pt],button[data-cs],button[data-pc]';
    var raw = $('penOpts'); if (shOn() && S.rawCard) { raw = document.createElement('div'); raw.innerHTML = S.rawCard; } // (3.79) the card before its controls went on shelves
    return [].slice.call(raw.querySelectorAll(sel)).slice(0, 16).map(function (b) {
      var c = b.cloneNode(true), sw = b.classList.contains('swatch');
      c.removeAttribute('id'); c.className = 'tl-op' + (sw ? ' sw' : '');
      if (!sw) { var t = (b.textContent || '').trim(); c.textContent = t.length > 9 ? t.slice(0, 8) + '…' : t; c.title = t; c.setAttribute('aria-label', t); }
      return c.outerHTML;
    });
  }
  // (3.40, B) Two arcs fanning out from the button, towards the middle of the screen.
  function openArcs(a, inner, outer, ph) {
    var cx = a.left + a.width / 2, cy = a.top + a.height / 2, W = innerWidth, H = innerHeight;
    var dir = Math.atan2(H / 2 - cy, W / 2 - cx), span = Math.PI * 0.95, R1 = ph ? 84 : 96, R2 = ph ? 146 : 166, s = ph ? 42 : 48, s2 = ph ? 38 : 44;
    var list1 = [{ wc: true }].concat(inner);
    function arc(list, rad, sz, cls) {
      var n = list.length, sp = Math.min(span, (n - 1) * (sz + 8) / rad + 0.0001);
      return list.map(function (it, i) {
        var ang = dir - sp / 2 + (n < 2 ? sp / 2 : sp * i / (n - 1)), st = 'left:' + Math.round(cx + rad * Math.cos(ang) - sz / 2) + 'px;top:' + Math.round(cy + rad * Math.sin(ang) - sz / 2) + 'px;width:' + sz + 'px;height:' + sz + 'px';
        if (it.wc) return '<button type="button" class="tl-rb tl-rcw" data-wc aria-label="This tool’s settings" title="This tool’s settings" style="' + st + '"><svg class="i"><use href="#i-tools"/></svg></button>';
        return tlBtn(it, 'tl-rb' + (cls || ''), st);
      }).join('');
    }
    var r = tlAdd(arc(list1, R1, s) + arc(outer, R2, s2, ' tl-ro'), 'tl-radial tl-arcs');
    r.style.left = '0px'; r.style.top = '0px'; r.style.width = W + 'px'; r.style.height = H + 'px';
    TL.radial = { el: r, id: null };
  }
  function openRadial(x, y, touchId, anchor) {
    closeRadial();
    // (3.40, #116) Two rings: the everyday tools inside, and every other tool on the rail outside, worked out from the
    // rail itself, so no tool is ever left out (before, a fixed list of nine left out Nudge/Smooth, Text art and Connect).
    // The middle button opens the settings of the tool in use (its sub-tools: Nudge or Smooth, pen kinds, sizes…).
    var all = tlItems(), INNER = ['hand', 'type', 'pen', 'erase', 'lasso', 'layers'];
    var inner = INNER.map(function (t) { return all.filter(function (z) { return (z.tool || z.act) === t; })[0]; }).filter(Boolean);
    var outer = all.filter(function (z) { return inner.indexOf(z) < 0; });
    var ph = TL.dev.indexOf('phone') === 0, R1 = ph ? 64 : 78, R = ph ? 118 : 142, s = ph ? 42 : 48, s2 = ph ? 38 : 44, W = innerWidth, H = innerHeight;
    if (outer.length > 10) R = Math.round(R * outer.length / 10);
    x = Math.max(R + s / 2 + 6, Math.min(W - R - s / 2 - 6, x)); y = Math.max(R + s / 2 + 6, Math.min(H - R - s / 2 - 6, y));
    function place(list, rad, sz, off) {
      return list.map(function (it, i) {
        var a = -Math.PI / 2 + (i + (off || 0)) * 2 * Math.PI / list.length;
        return tlBtn(it, 'tl-rb' + (rad === R ? ' tl-ro' : ''), 'left:' + Math.round(R + s / 2 + rad * Math.cos(a) - sz / 2) + 'px;top:' + Math.round(R + s / 2 + rad * Math.sin(a) - sz / 2) + 'px;width:' + sz + 'px;height:' + sz + 'px');
      }).join('');
    }
    var kind = PREF.rings || 'full', wc = '<button type="button" class="tl-rc" data-wc aria-label="This tool’s settings" title="This tool’s settings" style="left:' + (R + s / 2 - 22) + 'px;top:' + (R + s / 2 - 22) + 'px"><svg class="i"><use href="#i-tools"/></svg></button>';
    if (kind === 'arcs' && anchor) return openArcs(anchor, inner, outer, ph);
    if (kind === 'opts') { // (3.40, C) all the tools inside; the options of the tool in use outside (the same buttons as its card)
      var ops = optButtons();
      R1 = Math.max(R1, Math.round(all.length * (s + 6) / (2 * Math.PI))); R = R1 + (ph ? 56 : 64);
      x = Math.max(R + 40, Math.min(W - R - 40, x)); y = Math.max(R + 40, Math.min(H - R - 40, y));
      wc = '<button type="button" class="tl-rc" data-wc aria-label="This tool’s settings" title="This tool’s settings" style="left:' + (R + s / 2 - 22) + 'px;top:' + (R + s / 2 - 22) + 'px"><svg class="i"><use href="#i-tools"/></svg></button>';
      var hh = place(all, R1, s) + ops.map(function (o, i) {
        var a = -Math.PI / 2 + i * 2 * Math.PI / Math.max(ops.length, 8);
        return o.replace('<button ', '<button style="left:' + Math.round(R + s / 2 + R * Math.cos(a)) + 'px;top:' + Math.round(R + s / 2 + R * Math.sin(a)) + 'px" ');
      }).join('') + wc;
      var rc = tlAdd(hh, 'tl-radial'); var Sc = 2 * R + s;
      rc.style.width = rc.style.height = Sc + 'px'; rc.style.left = Math.round(x - Sc / 2) + 'px'; rc.style.top = Math.round(y - Sc / 2) + 'px';
      TL.radial = { el: rc, id: touchId }; return;
    }
    var h = place(inner, R1, s) + place(outer, R, s2, 0.5) + wc;
    var r = tlAdd(h, 'tl-radial'); var S = 2 * R + s;
    r.style.width = r.style.height = S + 'px'; r.style.left = Math.round(x - S / 2) + 'px'; r.style.top = Math.round(y - S / 2) + 'px';
    TL.radial = { el: r, id: touchId };
  }
  function closeRadial() { if (TL.radial) { TL.radial.el.remove(); TL.els = TL.els.filter(function (e) { return e !== TL.radial.el; }); TL.radial = null; } }
  // Hold one finger still on the page (half a second): the tools come round it. Slide onto one and lift to pick
  // it, or lift and tap. Not while picking or typing (holding means something there). Right-click with a mouse.
  document.addEventListener('pointerdown', function (e) {
    if ((PREF.tl || 'rail') !== 'pen1' || S.view !== 'note' || !e.target.closest || !e.target.closest('#canvasWrap')) return;
    if (TL.radial && !e.target.closest('.tl-radial')) { closeRadial(); return; }
    if (PREF.ringHold !== true) return; // (3.40, #116) holding a finger on the page no longer brings the tools; the button does
    if (e.pointerType !== 'touch' || PREF.tool === 'lasso' || PREF.tool === 'type' || PREF.tool === 'paper' || e.target.closest('.box, .ProseMirror')) return;
    // (3.40, #111) Only on the page itself: a finger resting on a slider, button or bar is not a hold.
    if (!e.target.closest('#canvasHost') || e.target.closest('button, input, label, select, textarea, a, .inkbar, .pkbar, .linkbar, .qn-scrollbtn, .qn-modebtn, .tool-opts, #penOpts')) return;
    if (TL.hold) { clearTimeout(TL.hold.t); TL.hold = null; return; } // a second finger: a gesture, not a hold
    var h = TL.hold = { x: e.clientX, y: e.clientY, id: e.pointerId, target: e.target };
    h.t = setTimeout(function () {
      if (TL.hold !== h) return; TL.hold = null;
      try { h.target.dispatchEvent(new PointerEvent('pointercancel', { pointerId: h.id, pointerType: 'touch', bubbles: true })); } catch (x) {}
      openRadial(h.x, h.y, h.id); TL.dragging = h.id;
      if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {}
    }, 480);
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (TL.hold && e.pointerId === TL.hold.id && Math.hypot(e.clientX - TL.hold.x, e.clientY - TL.hold.y) > 10) { clearTimeout(TL.hold.t); TL.hold = null; }
    if (TL.radial && TL.dragging === e.pointerId) {
      var on = document.elementFromPoint(e.clientX, e.clientY), b = on && on.closest && on.closest('.tl-radial button');
      Array.prototype.forEach.call(TL.radial.el.querySelectorAll('button'), function (x) { x.classList.toggle('hot', x === b); });
      e.preventDefault(); e.stopPropagation();
    }
  }, true);
  document.addEventListener('pointerup', function (e) {
    if (TL.hold && e.pointerId === TL.hold.id) { clearTimeout(TL.hold.t); TL.hold = null; }
    if (TL.radial && TL.dragging === e.pointerId) {
      TL.dragging = null; var hot = TL.radial.el.querySelector('.hot');
      e.preventDefault(); e.stopPropagation();
      if (hot) { hot.click(); closeRadial(); }
    }
  }, true);
  document.addEventListener('contextmenu', function (e) {
    if ((PREF.tl || 'rail') !== 'pen1' || S.view !== 'note' || !e.target.closest || !e.target.closest('#canvasWrap') || e.target.closest('.box, .ProseMirror')) return;
    e.preventDefault(); openRadial(e.clientX, e.clientY, null);
  });
  // The wheel shrinks to a small dot while you draw; tap the dot to bring it back.
  document.addEventListener('pointerdown', function (e) {
    var w = $('tools').querySelector('.tl-wheel'); if (!w || !e.target.closest) return;
    if (e.target.closest('#canvasWrap') && !e.target.closest('#tools')) { if (!w.classList.contains('mini')) { w.classList.add('mini'); } }
  }, true);
  (function () { // (3.39) holding the Layers button of Pen first opens all the tools round it
    var t = null, fired = false;
    $('tools').addEventListener('pointerdown', function (e) {
      var b = e.target.closest && e.target.closest('[data-radial-hold]'); if (!b) return; fired = false; clearTimeout(t);
      t = setTimeout(function () { fired = true; var r = b.getBoundingClientRect(); if (TL.dev === 'phone-l') openRadial(r.left + r.width / 2, r.top - 110, null); else openRadial(r.left - 120, r.top + r.height / 2, null); }, 450);
    }, true);
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (k) { $('tools').addEventListener(k, function () { clearTimeout(t); }, true); });
    $('tools').addEventListener('click', function (e) { if (fired && e.target.closest && e.target.closest('[data-radial-hold]')) { fired = false; e.stopPropagation(); e.preventDefault(); } }, true);
  })();
  $('tools').addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button'); if (!b) return;
    var w = b.closest('.tl-wheel');
    if (w && w.classList.contains('mini')) { e.stopPropagation(); e.preventDefault(); w.classList.remove('mini'); return; }
    if (b.dataset.qc && S.cpT && b.closest('.tl-colpop')) return; // (3.79) a colour for something else: the card itself sees to it
    if (b.dataset.qc) { e.stopPropagation(); setQuickColour(b.dataset.qc); var p = document.querySelector('.tl-colpop'); if (p) p.remove(); return; }
    if (b.hasAttribute('data-wc')) { e.stopPropagation(); var p2 = document.querySelector('.tl-colpop'); if (p2) p2.remove(); closeRadial(); showOpts(!$('tools').classList.contains('opts')); return; }
    if (b.hasAttribute('data-colpop')) { e.stopPropagation(); showOpts(false); colourPop(b); return; }
    if (b.hasAttribute('data-radial')) { e.stopPropagation(); if (TL.radial) { closeRadial(); return; } var r = b.getBoundingClientRect(); if (TL.dev === 'phone-l') openRadial(r.left + r.width / 2, r.top - 160, null, r); else openRadial(r.left - 170, r.top + r.height / 2, null, r); return; }
    if (b.closest('.tl-radial') && b.classList.contains('tl-op')) setTimeout(closeRadial, 0);
    if (b.hasAttribute('data-wspick')) { e.stopPropagation(); e.preventDefault(); wsPick(b); return; }
    if (b.dataset.wsv) { e.stopPropagation(); e.preventDefault(); var pw0 = $('tools').querySelector('.tl-wspop'); if (pw0) pw0.remove(); wsSet(b.dataset.wsv); return; }
    if (b.dataset.cm === 'undo') { e.stopPropagation(); $('undoBtn').click(); return; }
    if (b.dataset.cm === 'redo') { e.stopPropagation(); $('redoBtn').click(); return; }
    if (b.dataset.cm === 'opts') { e.stopPropagation(); showOpts(!$('tools').classList.contains('opts')); return; }
    if (b.closest('.tl-radial') && (b.dataset.tool || b.dataset.act)) setTimeout(closeRadial, 0);
  }, true);
  var tlResize = null;
  addEventListener('resize', function () { clearTimeout(tlResize); tlResize = setTimeout(function () { if (devClass() !== TL.dev || (PREF.tl || 'rail') !== 'rail') applyLayout(); }, 150); });
  var setTool1 = setTool;
  setTool = function (t) {
    setTool1(t);
    if (t && $('tools').querySelector('.tool-row [data-tool="' + t + '"]')) { var r = (PREF.recent || ['pen', 'erase', 'lasso', 'hand']).filter(function (x) { return x !== t; }); r.unshift(t); PREF.recent = r.slice(0, 6); }
    if ((PREF.tl || 'rail') === 'pen1' && $('tools').querySelector('.tl-pal')) { applyLayout(); return; }
    tlRefresh();
  };
  function setSide(left) { PREF.toolsLeft = !!left; savePref(); $('tools').classList.toggle('left', !!left); if (!$('layersPanel').classList.contains('hidden')) renderLayers(); }
  setSide(PREF.toolsLeft);
  applyLayout();
  document.addEventListener('pointerdown', function (e) {
    if (!$('tools').classList.contains('opts') || e.target.closest('#tools')) return;
    if (shOn() && !S.cardAct) { if ((SH.open || SH.pv) && e.target.closest('#canvasHost') && !e.target.closest('.inkbar, .pkbar, .linkbar, .selbar, button') && shDraws(e)) requestAnimationFrame(shCloseLoose); return; } // (3.79) a line is started: the shelf that isn't pinned closes
    if (palMode() && !S.cardAct && $('penOpts').classList.contains('pal')) { // (3.75, #282) the palette stays while you draw; a Bar's pop-up closes
      if (S.palPop && palMode() === 'bar' && !e.target.closest('.selbar, .inkbar, .pkbar, .pop, #toast')) { S.palPop = false; palShow(); }
      return;
    }
    showOpts(false);
  }, true);
  $('tools').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.act === 'closeopts') return showOpts(false);
    if (b.dataset.ptab != null) return palTab(+b.dataset.ptab); // (3.75, #282)
    if (b.hasAttribute('data-pinfo')) { S.palInfo = S.palInfo === true ? false : true; if (palMode() === 'bar') S.palPop = S.palInfo || S.palPop; palShow(); return palPlace(); } // (3.75, #284)
    if (b.hasAttribute('data-pfold')) { PREF.palFold = !PREF.palFold; savePref(); return setTool(PREF.tool); }
    if (b.dataset.qv && S.canvas) return S.canvas.ink().vectorAct(b.dataset.qv);
    if (b.dataset.qc && S.canvas) return S.canvas.ink().curveAct(b.dataset.qc);
    if (b.dataset.pc) { var pn = INKOPT.pen; if (b.dataset.pc === 'custom' && !(Array.isArray(pn.pcv) && pn.pcv.length === 4)) pn.pcv = PC_FIT[pn.pc || 'normal'].slice(); pn.pc = b.dataset.pc; applyInk(); savePref(); return setTool('pen'); }
    if (b.dataset.act === 'pencheck') return penCheck();
    if (b.dataset.act === 'side') return setSide(!PREF.toolsLeft);
    if (b.dataset.tool) {
      if (b.dataset.tool === PREF.tool) return showOpts(!!S.cardAct || !$('tools').classList.contains('opts'));
      PREF.picked = b.dataset.tool; S.palPop = false;
      S.shTap = shOn(); setTimeout(function () { S.shTap = false; }, 0); // (3.79.1) with shelves the size slider on the page must not show for the moment before the shelf opens: the rail made room for it and hopped
      setTool(b.dataset.tool);
      if (palMode()) { var pc = $('penOpts'); if (shOn() ? (SH.map ? !SH.none : /<(button|input)(?![^>]*data-act=)/.test(S.rawCard || '')) : pc.querySelector('button:not([data-act]), input, select')) showOpts(true); else { S.shTap = false; showOpts(false); } S.shTap = false; return; } // (3.75, #282) one tap: sub-tools and settings
      S.shTap = false; showOpts(false);
      if (!PREF.optsHint && $('penOpts').innerHTML) { PREF.optsHint = true; savePref(); toast('Tap the tool again for its settings.', null, null, 3000); }
      return;
    }
    if (b.dataset.finger) {
      PREF.finger = b.dataset.finger === 'auto' ? '' : b.dataset.finger; savePref();
      toast(b.dataset.finger === 'draw' ? 'Your finger draws. Two fingers still move and zoom the page.' : b.dataset.finger === 'scroll' ? 'Your finger moves the page; only the pen draws.' : 'Your finger draws until you use a pen.', null, null, 3000);
      return setTool(PREF.tool);
    }
    if (b.dataset.act === 'layers') return toggleLayers();
    if (b.dataset.act === 'voice') return voiceTool(); // (3.53) voice notes; (3.57) its choices are in its card
    if (b.dataset.act === 'transcribe') return transcribeTool(); // (3.57) a sound clip on the page written as cards
    if (b.dataset.vq) return voiceSub(b.dataset.vq);
    if (b.dataset.tq) return transcribeSub(b);
    if (b.dataset.act === 'image') { if (addHeld) { addHeld = false; return; } addToPage(); return; } // any files onto the page
    if (b.dataset.guide) { if (S.canvas) S.canvas.ink().guideToggle(b.dataset.guide); return setTool('guide'); }
    if (b.dataset.mir) { if (S.canvas) { var ci = S.canvas.ink(), mn = ci.mirrorState(); ci.mirrorSet(b.dataset.mir === '4' ? (mn === 4 ? 2 : 4) : null); } return; } // (3.85) mirrorInfo makes the card again
    if (b.dataset.vt) { INKOPT.vector[b.dataset.vt] = INKOPT.vector[b.dataset.vt] ? 0 : 1; applyInk(); savePref(); return setTool('vector'); } // (3.85) Round, From the middle
    if (b.dataset.gsnap != null) { INKOPT.guide.snap = INKOPT.guide.snap === false; applyInk(); savePref(); return setTool('guide'); }
    if (b.dataset.grul != null) { INKOPT.guide.rul = !INKOPT.guide.rul; applyInk(); savePref(); if (S.canvas) S.canvas.ink().viewChanged(); if (INKOPT.guide.rul && S.canvas && Math.abs(Math.sin(S.canvas.ink().turn ? S.canvas.ink().turn() : 0)) > 0.002) toast('The rulers show when the page is straight.'); return setTool('guide'); } // (3.87)
    if (b.dataset.gl) { if (S.canvas) S.canvas.ink().glAdd(b.dataset.gl); return setTool('guide'); }
    if (b.dataset.gclear != null) { if (S.canvas) S.canvas.ink().guideClear(); return setTool('guide'); }
    if (b.dataset.snap != null) { INKOPT.pen.snap = INKOPT.pen.snap === false; applyInk(); savePref(); return setTool('pen'); }
    if (b.dataset.vsnap) { snapToggle(b.dataset.vsnap); return setTool(PREF.tool); } // (3.68)
    if ((b.dataset.abs || b.dataset.abgrow != null || b.dataset.abbg != null || b.hasAttribute('data-abturn')) && abClick(b)) return; // (3.87)
    if (b.dataset.abm) { INKOPT.artboard.m = b.dataset.abm; applyInk(); savePref(); return setTool('artboard'); } // (3.52, #145)
    if (b.dataset.abgo) { if (S.canvas) S.canvas.goArtboard(b.dataset.abgo); showOpts(false); return; }
    if (b.dataset.rp) { e.stopPropagation(); $('pop').classList.add('hidden'); return rpUse(b.dataset.rp); } // (3.83) a ready pen; tapping the one in hand puts it back as saved
    if (b.dataset.rpsave != null) { e.stopPropagation(); return rpSave(); }
    if (b.dataset.cs != null) { var csSet = function () { if (b.dataset.cs) INKOPT.pen.cs = b.dataset.cs; else delete INKOPT.pen.cs; }; if (rpCur()) { csSet(); applyInk(); savePref(); } else switchPen(csSet); return setTool('pen'); }
    if (b.dataset.big != null) { PREF.bigSize = SIZE_MAX() <= 24; if (!PREF.bigSize && INKOPT.pen.s > 24) INKOPT.pen.s = 24; applyInk(); savePref(); return setTool('pen'); }
    if (b.dataset.pt != null) { if (b.dataset.pt) INKOPT.fill.pt = b.dataset.pt; else delete INKOPT.fill.pt; applyInk(); savePref(); return setTool('fill'); }
    if (b.dataset.newdef) return editStyle(b.dataset.newdef, null);
    if (b.dataset.editdef) { var dd = MYSTYLES.filter(function (d) { return d.id === b.dataset.editdef; })[0]; if (dd) editStyle(dd.k, dd); return; }
    if (b.dataset.brush) { rpLeave(); switchPen(function () { INKOPT.pen.b = b.dataset.brush; }); return setTool('pen'); }
    if (b.dataset.m) { INKOPT[b.dataset.k].m = b.dataset.m; return setTool(PREF.tool); }
    if (b.dataset.set) { var kv = b.dataset.set.split('.'); INKOPT[kv[0]][kv[1]] = b.dataset.v; if (kv[0] === 'curve' && kv[1] === 'k' && S.canvas) { applyInk(); S.canvas.ink().curveAct('kind', b.dataset.v); } if (kv[0] === 'vector' && S.canvas) { applyInk(); S.canvas.ink().vectorAct(kv[1] === 'k' ? 'kind' : kv[1] === 'how' ? 'how' : 'mode', b.dataset.v); } return setTool(PREF.tool); }
    if (b.dataset.cact) { if (S.canvas) S.canvas.ink().curveAct(b.dataset.cact); return; }
    if (b.dataset.vk) { if (S.canvas) S.canvas.ink().vecSet(b.dataset.vk, b.dataset.vv, 'card', 'change'); return; } // (3.66) Stroke and fill, shape settings, Size and place
    if (b.dataset.vact) { if (S.canvas) S.canvas.ink().vectorAct(b.dataset.vact, b.dataset.v); return; } // (3.64) a dimmed one says what it needs
    if (b.dataset.gr || b.hasAttribute('data-gradd')) return gradTap(b, 'card'); // (3.87)
    if (b.dataset.anyc != null) return colourPop(b, shTarget((b.dataset.anyv != null ? '@v.' : '@') + b.dataset.anyc, b)); // (3.79) any colour: the Colours card
    if (b.dataset.eyek) { var ek = b.dataset.eyek; eyedrop(function (c) { INKOPT[ek].c = c; noteColour(c); applyInk(); savePref(); setTool(PREF.tool); }); return; }
    if (b.dataset.sw) { INKOPT[b.dataset.sw].c = b.dataset.c; noteColour(b.dataset.c); applyInk(); savePref(); return setTool(PREF.tool); }
    if (b.dataset.pnew) { S.paperK = b.dataset.pnew; S.canvas.addPaper(b.dataset.pnew, b.dataset.pnew === 'sticky' ? (PREF.stickyC || STICKY_C[0]) : null); setTool(PREF.tool === 'paper' ? 'paper' : 'type'); showOpts(false); return; } // (3.77, #262) the card closes: the new paper is in view, ready to type on
    if (b.dataset.pset != null) { if (!S.canvas.paper(b.dataset.pset, b.dataset.pset === 'sticky' ? (PREF.stickyC || STICKY_C[0]) : null)) toast('Pick or type in a text box first.'); return setTool(PREF.tool === 'paper' ? 'paper' : 'type'); }
    if (b.dataset.pcadd != null || b.dataset.pcpal != null) { // (3.92, #306)
      var pcSet = function (c, done) { if (!done) return; PREF.stickyC = c; savePref(); var pq = S.canvas.paperOf && S.canvas.paperOf(); if (pq && pq.st === 'sticky') S.canvas.paper('sticky', c); setTool(PREF.tool === 'paper' ? 'paper' : PREF.tool === 'link' ? 'link' : 'type'); };
      if (b.dataset.pcpal != null) return cardPalPick(b, function () { setTool(PREF.tool === 'link' ? 'link' : PREF.tool === 'paper' ? 'paper' : 'type'); });
      var pcT = cardKeep(null, function () { return PREF.stickyC || STICKY_C[0]; }, pcSet); if (pcT) colourPop(b, pcT); return;
    }
    if (b.dataset.pcol) { PREF.stickyC = b.dataset.pcol; savePref(); var pc = S.canvas.paperOf && S.canvas.paperOf(); if (pc && pc.st === 'sticky') S.canvas.paper('sticky', b.dataset.pcol); return setTool(PREF.tool === 'paper' ? 'paper' : 'type'); }
    if (b.dataset.lnke != null) { PREF.linkE = b.dataset.lnke; savePref(); return setTool('link'); }
    if (b.dataset.lnkk) { PREF.linkK = b.dataset.lnkk; savePref(); return setTool('link'); }
    if (b.dataset.tf || b.dataset.tls || b.dataset.tps || b.dataset.ttk) {
      if (b.dataset.tf === 'collect') return collectAdd(); // (3.59)
      if (b.dataset.tf === 'image') return pickImage(); // (3.71, #145) as the formatting bar's Picture
      var tt = S.canvas && S.canvas.textTarget && S.canvas.textTarget(); if (!tt) { toast('Double tap a text box first (or empty space for new text).'); return; }
      if (b.dataset.tls) { S.canvas.boxSpacing('ls', +b.dataset.tls === 1.55 ? null : b.dataset.tls); return setTool('type'); }
      if (b.dataset.ttk) { S.canvas.boxSpacing('tk', +b.dataset.ttk === 0 ? null : b.dataset.ttk); return setTool('type'); }
      if (b.dataset.tps) { S.canvas.boxSpacing('ps', +b.dataset.tps === 0.35 ? null : b.dataset.tps); return setTool('type'); }
      return fmtDo(b.dataset.tf, b, tt.ed, !tt.typing);
    }
    if (b.dataset.tfont != null) { INKOPT.text.font = b.dataset.tfont; applyInk(); savePref(); return setTool('text'); }
  });
  // While artistic text is being written, tapping the Text card's buttons keeps the keyboard and the writing going.
  $('tools').addEventListener('pointerdown', function (e) {
    if (S.canvas && S.canvas.ink().editingText() && e.target.closest('button') && !e.target.closest('[data-act=closeopts]')) e.preventDefault();
    if (S.canvas && S.canvas.active() && e.target.closest('[data-tf], [data-tls], [data-tps], [data-ttk]')) e.preventDefault(); // keep typing (3.28)
  });
  $('tools').addEventListener('input', function (e) {
    var t = e.target;
    if (t.dataset.vk) { if (S.canvas && t.type !== 'number') S.canvas.ink().vecSet(t.dataset.vk, t.value, 'card', 'input'); return; } // (3.66)
    if (t.dataset.k) { INKOPT[t.dataset.k][t.dataset.f] = +t.value / +t.dataset.scale; inkSoon(true); }
    if (t.dataset.cw != null && S.canvas) S.canvas.ink().curveWeight(Math.pow(10, +t.value / 50));
  });
  $('tools').addEventListener('change', function (e) { if (e.target.dataset.abk && abNum(e)) return; if (e.target.dataset.vk) { if (S.canvas) S.canvas.ink().vecSet(e.target.dataset.vk, e.target.value, 'card', 'change'); return; } if (e.target.dataset.cw != null && S.canvas) S.canvas.ink().curveWeight(Math.pow(10, +e.target.value / 50), true); });

  // ---------- Movable bars and cards (3.51, #137/#177) ----------
  // Every tool bar and card has a grip (the short line on its top, or on its left for a bar lying across) to move it,
  // and the ones where it makes sense a resize mark at the bottom: a tool bar then flows into more columns (or rows),
  // a card gets wider or taller. Positions are kept on this device per layout and per screen kind and turn (PREF.mv),
  // as a share of the free room, so a bar left at an edge stays at that edge. Always kept on the screen, and a bar is
  // never made smaller than its tools: every tool stays visible. Settings › Tool layout › Reset positions.
  // The grip and the mark are ::before / ::after of the bar itself (they survive its contents being rebuilt); only a
  // pointerdown on them starts anything, so drawing on the page never runs this code beyond one class test.
  var MV = { live: null, ro: null, t: 0 };
  function mvKey() { return (PREF.tl || 'rail') + '.' + (TL.dev || devClass()); }
  function mvSaved() { var a = PREF.mv && PREF.mv[mvKey()]; return a || {}; }
  function mvItems() { // { k: name, g: element with the grip, m: element that moves, z: 'flow' | 'box' | '' }
    var tl = PREF.tl || 'rail', T = $('tools'), out = [];
    function add(k, g, m, z) { if (g) out.push({ k: k, g: g, m: m || g, z: z || '' }); }
    if (tl === 'rail' || tl === 'pucks') add('bar', T.querySelector('.tool-row'), T, 'flow');
    add('wscol', T.querySelector('.tl-wscol'), null, 'flow');
    add('wslay', T.querySelector('.tl-wslayers')); add('wstop', T.querySelector('.tl-wstop'));
    add('pal', T.querySelector('.tl-pal'), null, 'flow');
    add('puckl', T.querySelector('.tl-pucks-l')); add('puckr', T.querySelector('.tl-pucks-r'));
    add('nesth', document.querySelector('.lin-hist')); // (3.100, #360)
    if (!shOn()) add('card', $('penOpts'), null, 'box'); add('quick', $('toolQuick')); add('size', $('penQuick')); add('layers', $('layersPanel'), null, 'box'); add('history', $('histPanel'), null, 'box');
    return out;
  }
  // (3.97, #331) A bar of buttons is moved by holding it anywhere, and can be turned from upright to lying and back: by the menu
  // that a hold without a move opens, or at the edges of the screen. PREF.bars { hold: 'bar' (the whole bar comes along) | 'tool'
  // (a tool moves along the bar; pulled out of it, the bar comes along), edge, shelf: 'lie' | 'stand' beside a lying tool bar,
  // line: the short line of 3.51 too }. Panels with words or sliders, and the size puck (dragging it sets the size), keep the line.
  var MVH = { bar: 1, wscol: 1, wslay: 1, wstop: 1, pal: 1, puckr: 1, nesth: 1 };
  function barsP(v) { if (v) { PREF.bars = Object.assign({}, PREF.bars, v); savePref(); } return Object.assign({ hold: 'bar', edge: 1, shelf: 'lie', line: 0 }, PREF.bars); }
  function mvNat(it) { var tl = PREF.tl || 'rail'; return it.k === 'wstop' || it.k === 'nesth' || (it.k === 'bar' && tl === 'pucks') || (it.k === 'pal' && TL.dev === 'phone-l'); } // lying from the start?
  function lies(r) { return !!r && r.width > r.height * 1.4; }
  function mvShown(e) { var r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).display !== 'none' ? r : null; }
  function mvCells(g) { return [].filter.call(g.children, function (c) { return c.offsetWidth || c.offsetHeight; }); }
  function mvPitch(g) { var c = mvCells(g)[0], cs = getComputedStyle(g), gap = parseFloat(cs.gap) || 3; return c ? [c.offsetWidth + gap, c.offsetHeight + gap] : [46, 46]; }
  function mvCols(it, want) { // columns for a tool bar: never so few that it runs off the screen top to bottom, nor so many it runs off sideways
    var g = it.g, n = mvCells(g).length || 1, p = mvPitch(g), W = innerWidth, H = innerHeight;
    var maxC = Math.max(1, Math.floor((W - 34) / p[0])), maxR = Math.max(1, Math.floor((H - 70) / p[1]));
    return Math.max(Math.ceil(n / maxR), Math.min(maxC, n, Math.max(1, Math.round(want || 1))));
  }
  // (3.77, #274) A rail whose tools don't fit turns into two columns by itself (more only if two don't fit either), and back
  // into one when there is room. A size set by hand stays as it was set.
  function mvAuto(it) { // columns, or 0: they fit
    var g = it.g; if (it.k !== 'wscol' && (it.k !== 'bar' || (PREF.tl || 'rail') !== 'rail')) return 0;
    g.classList.remove('mv-flow'); var room = g.clientHeight, need = g.scrollHeight; if (!room || need <= room + 2) return 0;
    var n = mvCells(g).length, p = mvPitch(g), rows = Math.max(1, Math.floor((room - (need - n * p[1])) / p[1]));
    return Math.max(2, Math.min(Math.ceil(n / rows), Math.floor((innerWidth - 34) / p[0])));
  }
  function mvSize(it, s) { // apply (or clear) a saved size
    var g = it.g;
    if (it.z === 'flow' || MVH[it.k]) {
      var d = (s && !s.c && s.d) || '', n = mvCells(g).length, p = mvPitch(g), c; // (3.97, #331) d: 'h' lying, 'v' upright, as turned by hand; in one line if there is room, else in as few as fit
      if (d && d === (mvNat(it) ? 'h' : 'v') && it.z !== 'flow') d = '';
      var fits = d && n * (d === 'h' ? p[0] : p[1]) + 24 <= (d === 'h' ? innerWidth : innerHeight) - 16;
      c = s && s.c ? mvCols(it, s.c) : d ? (fits ? 0 : mvCols(it, d === 'h' ? n : 1)) : it.z === 'flow' ? mvAuto(it) : 0;
      g.classList.toggle('mv-h', d === 'h' && fits); g.classList.toggle('mv-v', d === 'v' && fits);
      g.classList.toggle('mv-flow', c > 0); g.classList.toggle('mv-lf', c > 0 && d === 'h'); if (c > 0) g.style.setProperty('--mvc', c); return;
    }
    if (it.z === 'box') {
      var b = !!(s && s.w); g.classList.toggle('mv-box', b); if (!b) return;
      g.style.setProperty('--mvw', Math.round(Math.min(innerWidth - 16, Math.max(180, s.w))) + 'px');
      g.style.setProperty('--mvh', Math.round(Math.min(innerHeight - 16, Math.max(120, s.h))) + 'px');
    }
  }
  function mvPlace(it, s) { // a share of the free room to screen pixels, always on the screen
    var m = it.m, r = mvShown(m); if (!r) return;
    var W = innerWidth, H = innerHeight, x = 8 + Math.max(0, Math.min(1, s.x)) * Math.max(0, W - 16 - r.width), y = 8 + Math.max(0, Math.min(1, s.y)) * Math.max(0, H - 16 - r.height);
    m.style.setProperty('--mvx', Math.round(x) + 'px'); m.style.setProperty('--mvy', Math.round(y) + 'px');
    if (m === $('tools') && (PREF.tl || 'rail') === 'rail') m.classList.toggle('left', x + r.width / 2 < W / 2); // the card opens on the side with room
  }
  function mvZone(g, x, y) { // 'move' on the grip, 'size' on the resize mark, '' elsewhere
    var r = g.getBoundingClientRect(), row = g.classList.contains('mv-row'), G = 22;
    if (g.classList.contains('mv-rs') && (row ? x > r.right - G : y > r.bottom - G)) return 'size';
    if (g.classList.contains('mv-nl')) return ''; // no line: holding it moves it
    return (row ? x < r.left + G : y < r.top + G) ? 'move' : '';
  }
  function mvTouch(e) { // a finger on a grip must not scroll the bar instead (only on the bars themselves, so the page's touches are never held up)
    if (e.target === e.currentTarget && e.touches.length === 1 && mvZone(e.currentTarget, e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault();
  }
  function mvApply() {
    var sv = mvSaved(), items = mvItems();
    (MV.hosts || []).forEach(function (o) { if (!items.some(function (it) { return it.g === o.g; })) { o.g.classList.remove('mv-on', 'mv-rs', 'mv-row', 'mv-flow', 'mv-box', 'mv-h', 'mv-v', 'mv-lf', 'mv-nl'); if (!items.some(function (it) { return it.m === o.m; })) o.m.classList.remove('mv-free'); } });
    MV.hosts = items;
    items.forEach(function (it) {
      var s = sv[it.k], g = it.g, cs = getComputedStyle(g);
      g.classList.add('mv-on'); g.classList.toggle('mv-rs', !!it.z);
      if (!g._mvT) { g._mvT = true; g.addEventListener('touchstart', mvTouch, { passive: false }); }
      g.classList.toggle('mv-nl', !!MVH[it.k] && !barsP().line); mvSize(it, s);
      if (MVH[it.k] && !g._mvH) { g._mvH = true; g.addEventListener('touchmove', function (e) { if ((MV.h && MV.h.on || MV.live) && e.cancelable) e.preventDefault(); }, { passive: false }); }
      g.classList.toggle('mv-row', !(s && s.c) && cs.display.indexOf('flex') > -1 && cs.flexDirection === 'row' && cs.flexWrap === 'nowrap');
      var free = !!(s && s.x != null); it.m.classList.toggle('mv-free', free);
      if (free) mvPlace(it, s);
      if (window.ResizeObserver) { if (!MV.ro) MV.ro = new ResizeObserver(function () { if (!MV.live) mvSoon(); }); MV.ro.observe(it.m); }
    });
    if (!(sv.bar && sv.bar.x != null) && (PREF.tl || 'rail') === 'rail') $('tools').classList.toggle('left', !!PREF.toolsLeft);
    placeMini(); // (3.77, #274) the rail may have become wider or narrower
    if (!$('fmtBar').classList.contains('hidden')) mvFmt();
    var low = items.filter(function (it) { return it.k === 'bar' || it.k === 'wscol'; }).map(function (it) { return mvShown(it.g); }).filter(function (r) { return lies(r) && r.top > innerHeight / 2; })[0]; // (3.97, #331) the quick panel and the size slider stand above a lying tool bar
    ['toolQuick', 'penQuick'].forEach(function (id) { var e = $(id); if (!e || !low && !e.style.marginBottom) return; e.style.marginBottom = ''; var r = !mvFree(e) && low && mvShown(e); if (r && r.left < low.right && r.right > low.left && r.bottom > low.top - 6) e.style.marginBottom = Math.round(r.bottom - low.top + 8) + 'px'; });
  }
  function mvFmt() { // (3.97, #331) the formatting bar shows at the foot of the screen: a lying tool bar there stands on it, and goes back after
    if (MV.live) return; var it = mvItems().filter(function (q) { return (q.k === 'bar' || q.k === 'wscol') && mvFree(q.m); })[0], r = it && mvShown(it.g), f = $('fmtBar'), fr = r && lies(r) && !shKb() && !f.classList.contains('hidden') && mvShown(f), was = MV.up;
    if (fr && r.bottom > fr.top - 2 && r.top < fr.bottom) { MV.up = true; it.m.style.setProperty('--mvy', Math.round(fr.top - 6 - r.height) + 'px'); } else if (was && !fr) { MV.up = false; if (it && mvSaved()[it.k]) mvPlace(it, mvSaved()[it.k]); } else return;
    if ($('tools').classList.contains('opts')) placeOpts();
  }
  function mvSoon() { cancelAnimationFrame(MV.t); MV.t = requestAnimationFrame(function () { if (!MV.live) mvApply(); }); }
  function mvFree(m) { return m && m.classList.contains('mv-free'); }
  addEventListener('resize', function () { clearTimeout(MV.rt); MV.rt = setTimeout(mvApply, 160); });
  function mvSave(it, part) { if (window.QNUsage) QNUsage.layout('move:' + it.k, part); PREF.mv = PREF.mv || {}; var a = PREF.mv[mvKey()] = PREF.mv[mvKey()] || {}; a[it.k] = Object.assign(a[it.k] || {}, part); savePref(); }
  function mvShare(m, x, y) { var r = m.getBoundingClientRect(), W = innerWidth, H = innerHeight; return { x: W - 16 - r.width > 0 ? (x - 8) / (W - 16 - r.width) : 0, y: H - 16 - r.height > 0 ? (y - 8) / (H - 16 - r.height) : 0 }; }
  function mvAvoid(it) { // after a drop: step out of whatever it landed on (other bars, the menu button, the top bar), if there is room
    var m = it.m, W = innerWidth, H = innerHeight, others = [];
    mvItems().forEach(function (o) { if (o.m !== m && (!m.contains(o.m) || /^puck/.test(o.k)) && !o.m.contains(m)) { var r = mvShown(o.m); if (r) others.push(r); } });
    ['menuFab', 'topChrome', 'tabBar', 'viewCtl'].forEach(function (id) { var e = $(id), r = e && mvShown(e); if (r && r.height < H / 2) others.push(r); });
    [].forEach.call(document.querySelectorAll('.qn-modebtn, .qn-scrollbtn, .qn-spacebtn, .qn-tidybtn'), function (e) { var r = mvShown(e); if (r) others.push(r); });
    // (3.97) the nearest place that is clear of all of them at once (one after the other, it could be pushed back onto the first)
    var r = m.getBoundingClientRect(), w = r.width, h = r.height, xs = [r.left], ys = [r.top], best = null, bd = Infinity;
    others.forEach(function (o) { xs.push(o.left - 6 - w, o.right + 6); ys.push(o.top - 6 - h, o.bottom + 6); });
    xs.forEach(function (x) { if (x < 7.5 || x + w > W - 7.5) return; ys.forEach(function (y) {
      if (y < 7.5 || y + h > H - 7.5) return; var d = Math.hypot(x - r.left, y - r.top); if (d >= bd) return;
      if (!others.some(function (o) { return x < o.right && x + w > o.left && y < o.bottom && y + h > o.top; })) { bd = d; best = [x, y]; }
    }); });
    if (best && bd > 0.5) { m.style.setProperty('--mvx', Math.round(best[0]) + 'px'); m.style.setProperty('--mvy', Math.round(best[1]) + 'px'); }
  }
  // (3.62, #241) Snap spots: while a bar or card is moved, thin guide lines show where it will click into place (the left edge,
  // the middle and the right edge of the screen; under the workspace row, the middle of the screen height and the bottom), and
  // it snaps when within a thumb's width of one. The positions are worked out once, when the drag starts.
  var MV_SNAP = 16;
  function mvSpots(it, bw, bh) {
    var W = innerWidth, H = innerHeight, under = 8;
    ['topChrome', 'tabBar'].forEach(function (id) { var r = mvShown($(id)); if (r && r.height < H / 2) under = Math.max(under, r.bottom + 8); });
    var ws = $('tools').querySelector('.tl-wstop'); if (ws && ws !== it.m) { var wr = mvShown(ws); if (lies(wr) && wr.top < H / 3) under = Math.max(under, wr.bottom + 8); }
    var sx = [8, Math.round((W - bw) / 2), Math.round(W - 8 - bw)], sy = [Math.round(under), Math.round((H - bh) / 2), Math.round(H - 8 - bh)];
    return { x: sx, y: sy, gx: [8, Math.round(W / 2), W - 8], gy: [sy[0], Math.round(H / 2), H - 8], bw: bw, bh: bh };
  }
  function mvNear(v, arr) { var k = -1, d = MV_SNAP; arr.forEach(function (a, i) { var q = Math.abs(v - a); if (q < d) { d = q; k = i; } }); return k; }
  function mvGuides(sp, on) { // make (on === undefined), light up (on = [ix, iy]) or remove (on === null) the guide lines
    var box = $('mvGuides');
    if (on === null) { if (box) box.remove(); return; }
    if (!box) {
      box = document.createElement('div'); box.id = 'mvGuides'; box.setAttribute('aria-hidden', 'true');
      box.innerHTML = [0, 1, 2].map(function (i) { return '<i class="mvg v" style="left:' + sp.gx[i] + 'px"></i>'; }).join('') + [0, 1, 2].map(function (i) { return '<i class="mvg h" style="top:' + sp.gy[i] + 'px"></i>'; }).join('');
      document.body.appendChild(box);
    }
    var all = box.children; for (var i = 0; i < 6; i++) all[i].classList.toggle('on', !!on && (i < 3 ? on[0] === i : on[1] === i - 3));
  }
  document.addEventListener('pointerdown', function (e) {
    var g = e.target; if (!g.classList || !g.classList.contains('mv-on') || MV.live) return;
    var mode = mvZone(g, e.clientX, e.clientY); if (!mode) return;
    var it = mvItems().filter(function (x) { return x.g === g; })[0]; if (!it) return;
    e.preventDefault(); e.stopPropagation(); mvStart(it, mode, e.pointerId, e.clientX, e.clientY);
  }, true);
  function mvStart(it, mode, id, x0, y0) { // the bar goes with this pointer, from x0, y0 on
    var g = it.g, r = g.getBoundingClientRect(), mr = it.m.getBoundingClientRect(); mvMenuOff();
    if (!mvFree(it.m)) { // let go of its usual place without a jump: the bar stays where it is on the screen
      it.m.style.setProperty('--mvx', Math.round(mr.left) + 'px'); it.m.style.setProperty('--mvy', Math.round(mr.top) + 'px'); it.m.classList.add('mv-free');
      var r1 = g.getBoundingClientRect();
      it.m.style.setProperty('--mvx', Math.round(mr.left + r.left - r1.left) + 'px'); it.m.style.setProperty('--mvy', Math.round(mr.top + r.top - r1.top) + 'px');
      mr = it.m.getBoundingClientRect();
    }
    var st = MV.live = { it: it, mode: mode, id: id, x: x0, y: y0, l: mr.left, t: mr.top, w: r.width, h: r.height, n: mvCells(g).length, p: mvPitch(g), c: +getComputedStyle(g).getPropertyValue('--mvc') || 1 };
    st.turn = mode === 'move' && !!MVH[it.k] && st.n > 1 && !!barsP().edge; if (st.turn) { var tb = document.querySelector('#topChrome .bar'), tr = tb && mvShown(tb); st.top = (tr ? tr.bottom : 0) + 34; }
    document.documentElement.classList.add('mv-dragging');
    if (mode === 'move') { st.sp = mvSpots(it, mr.width, mr.height); mvGuides(st.sp); }
    try { g.setPointerCapture(id); } catch (x) {}
    function mv(ev) {
      if (ev.pointerId !== st.id) return; ev.preventDefault();
      var dx = ev.clientX - st.x, dy = ev.clientY - st.y, m = it.m, W = innerWidth, H = innerHeight;
      if (st.mode === 'move') {
        if (st.turn) { // at the sides it stands, at the top and the bottom it lies; the nearest edge counts, and in a corner it stays as it is
          var near = [[ev.clientX, 'v'], [W - ev.clientX, 'v'], [ev.clientY - st.top + 34, 'h'], [H - ev.clientY, 'h']].sort(function (a, b) { return a[0] - b[0]; }), other = near.filter(function (q) { return q[1] !== near[0][1]; })[0], to = near[0][0] < 48 && other[0] - near[0][0] > 16 ? near[0][1] : '';
          if (to && to !== (lies(g.getBoundingClientRect()) ? 'h' : 'v')) {
            st.d = to; mvSize(it, { d: to }); g.classList.toggle('mv-row', g.classList.contains('mv-h')); var tb1 = m.getBoundingClientRect(); st.l = ev.clientX - tb1.width / 2; st.t = ev.clientY - tb1.height / 2; st.x = ev.clientX; st.y = ev.clientY; dx = dy = 0;
            st.sp = mvSpots(it, tb1.width, tb1.height); st.snapped = ''; if (navigator.vibrate) try { navigator.vibrate(8); } catch (x) {}
          }
        }
        var b = m.getBoundingClientRect(), nx = Math.max(8, Math.min(W - 8 - b.width, st.l + dx)), ny = Math.max(8, Math.min(H - 8 - b.height, st.t + dy));
        if (st.sp) { var ix = mvNear(nx, st.sp.x), iy = mvNear(ny, st.sp.y); if (ix > -1) nx = st.sp.x[ix]; if (iy > -1) ny = st.sp.y[iy]; var key = ix + ',' + iy; if (key !== st.snapped) { st.snapped = key; mvGuides(st.sp, [ix, iy]); if ((ix > -1 || iy > -1) && navigator.vibrate) try { navigator.vibrate(6); } catch (x) {} } }
        m.style.setProperty('--mvx', Math.round(nx) + 'px');
        m.style.setProperty('--mvy', Math.round(ny) + 'px');
        if (m === $('tools') && (PREF.tl || 'rail') === 'rail') m.classList.toggle('left', nx + b.width / 2 < W / 2);
        if (!mvFree($('penOpts')) && $('tools').classList.contains('opts') && (shOn() || (PREF.tl || 'rail') !== 'rail')) placeOpts();
      } else if (it.z === 'flow') {
        var want = Math.abs(dx) > Math.abs(dy) ? (st.w + dx) / st.p[0] : st.n / Math.max(1, Math.round((st.h + dy - 40) / st.p[1]));
        st.cols = mvCols(it, want); mvSize(it, { c: st.cols }); g.classList.remove('mv-row');
      } else {
        st.sz = { w: Math.min(W - 8 - st.l, st.w + dx), h: Math.min(H - 8 - st.t, st.h + dy) }; mvSize(it, st.sz);
      }
    }
    function up(ev) {
      if (ev.pointerId !== st.id) return;
      g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      document.documentElement.classList.remove('mv-dragging'); mvGuides(null, null); g.classList.remove('mv-up');
      var m = it.m, part = {}; if (st.d) { part.d = st.d; part.c = null; }
      if (st.mode === 'size') { if (st.cols) part.c = st.cols; if (st.sz) { var gr = g.getBoundingClientRect(); part.w = gr.width; part.h = gr.height; } }
      else mvAvoid(it);
      var b = m.getBoundingClientRect(), keep = mvShare(m, b.left, b.top); part.x = keep.x; part.y = keep.y;
      MV.live = null; delete $('layersPanel').dataset.pk; mvSave(it, part); mvApply();
      if ((PREF.tl || 'rail') === 'ws') wsFitSoon();
      if ($('tools').classList.contains('opts')) placeOpts();
    }
    g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    return mv;
  }
  // (3.97, #331) Holding a bar. A finger, the pen or a mouse resting on it for 0.38 s lifts it; then dragging moves it, and letting
  // go opens its menu. A mouse may also just drag. With hold 'tool' the tools' own handler (below, #125) has the first say.
  function mvItemAt(e) { return e && e.closest && e.closest('.mv-on') ? mvItems().filter(function (it) { return MVH[it.k] && it.g.contains(e); })[0] : null; }
  var MV_TOOL = 'button[data-tool]:not([data-tool=""])';
  function mvHoldEnd() { var h = MV.h; if (!h) return; clearTimeout(h.t); h.it.g.classList.remove('mv-up'); MV.h = null; }
  function mvLift() { var h = MV.h; if (!h) return; if (!h.it.g.isConnected) return mvHoldEnd(); h.on = true; h.it.g.classList.add('mv-up'); if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {} }
  document.addEventListener('pointerdown', function (e) {
    var t = e.target; if (MV.menu && !(t.closest && t.closest('.mv-menu'))) mvMenuOff();
    if (MV.arr && !(t.closest && t.closest('#toast'))) { if (!(t.closest && t.closest('#tools ' + MV_TOOL))) { mvArr(false); e.preventDefault(); e.stopPropagation(); MV.sw = Date.now(); } return; }
    if (MV.h || MV.live) { mvHoldEnd(); return; }
    var it = e.button ? null : mvItemAt(t); if (!it || t === it.g && mvZone(t, e.clientX, e.clientY)) return;
    if (barsP().hold === 'tool' && t.closest(MV_TOOL)) return;
    MV.h = { it: it, id: e.pointerId, x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse', on: false }; MV.h.t = setTimeout(mvLift, 380);
  }, true);
  document.addEventListener('pointermove', function (e) {
    var h = MV.h; if (!h || e.pointerId !== h.id) return; var d = Math.hypot(e.clientX - h.x, e.clientY - h.y);
    if (!h.on) { if (d > 10) { if (h.mouse) mvLift(); else mvHoldEnd(); } if (!MV.h || !MV.h.on) return; }
    if (d < 8) return; clearTimeout(h.t); MV.h = null; MV.sw = Infinity; mvStart(h.it, 'move', h.id, h.x, h.y)(e);
  }, true);
  document.addEventListener('pointerup', function (e) { if (MV.sw === Infinity) MV.sw = Date.now(); var h = MV.h; if (!h || e.pointerId !== h.id) return; mvHoldEnd(); if (h.on) { MV.sw = Date.now(); mvMenu(h.it, e.clientX, e.clientY); } }, true);
  document.addEventListener('pointercancel', function (e) { if (MV.sw === Infinity) MV.sw = 0; if (MV.h && e.pointerId === MV.h.id) mvHoldEnd(); }, true);
  document.addEventListener('click', function (e) { if (MV.sw && (MV.sw === Infinity || Date.now() - MV.sw < 400) && !(e.target.closest && e.target.closest('.mv-menu'))) { MV.sw = 0; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  document.addEventListener('contextmenu', function (e) { if (mvItemAt(e.target)) e.preventDefault(); }, true);
  function mvMenuOff() { if (MV.menu) { MV.menu.remove(); MV.menu = null; } }
  function mvMenu(it, x, y) { // hold and let go: turn it, put its tools in order, back to its place
    mvMenuOff(); var r = it.g.getBoundingClientRect(), lie = lies(r), W = innerWidth, H = innerHeight, m = MV.menu = document.createElement('div'); m.className = 'mv-menu'; m.setAttribute('role', 'menu');
    function b(k, d, t) { return '<button type="button" role="menuitem" data-mvm="' + k + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + d + '</svg>' + t + '</button>'; }
    m.innerHTML = (mvCells(it.g).length > 1 ? b('turn', lie ? '<rect x="8" y="3" width="8" height="18" rx="4"/><path d="M12 7v0M12 12v0M12 17v0"/>' : '<rect x="3" y="8" width="18" height="8" rx="4"/><path d="M7 12h0M12 12h0M17 12h0"/>', lie ? 'Stand it up' : 'Lay it down') : '') +
      (it.g.querySelectorAll(MV_TOOL).length > 1 ? b('arr', '<path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/>', 'Arrange tools') : '') + b('home', '<path d="M5 11a7.500 7.500 0 1 1 1 5M5 4v7h7"/>', 'Back to its place');
    document.body.appendChild(m); var w = m.offsetWidth, h = m.offsetHeight, mx, my;
    if (lie) { mx = x - w / 2; my = (r.top + r.bottom) / 2 > H / 2 ? r.top - 8 - h : r.bottom + 8; } else { mx = (r.left + r.right) / 2 > W / 2 ? r.left - 8 - w : r.right + 8; my = y - h / 2; }
    m.style.left = Math.round(Math.max(8, Math.min(W - 8 - w, mx))) + 'px'; m.style.top = Math.round(Math.max(8, Math.min(H - 8 - h, my))) + 'px';
    m.addEventListener('click', function (e) { var q = e.target.closest('[data-mvm]'); if (!q) return; q = q.dataset.mvm; mvMenuOff(); if (q === 'turn') mvTurn(it); else if (q === 'arr') mvArr(true); else mvHome(it); });
    if (window.QNUsage) QNUsage.layout('barmenu:' + it.k);
  }
  function mvAfter() { delete $('layersPanel').dataset.pk; mvApply(); if ((PREF.tl || 'rail') === 'ws') wsFitSoon(); if ($('tools').classList.contains('opts')) placeOpts(); }
  function mvTurn(it) { // round its own middle, on the screen, and clear of the other bars
    var g = it.g, m = it.m, r = g.getBoundingClientRect(), mr = m.getBoundingClientRect(), d = lies(r) ? 'v' : 'h', W = innerWidth, H = innerHeight;
    m.style.setProperty('--mvx', Math.round(mr.left) + 'px'); m.style.setProperty('--mvy', Math.round(mr.top) + 'px'); m.classList.add('mv-free'); mvSize(it, { d: d });
    var b = m.getBoundingClientRect(), x = Math.max(8, Math.min(W - 8 - b.width, (r.left + r.right - b.width) / 2)), y = Math.max(8, Math.min(H - 8 - b.height, (r.top + r.bottom - b.height) / 2));
    m.style.setProperty('--mvx', Math.round(x) + 'px'); m.style.setProperty('--mvy', Math.round(y) + 'px'); mvAvoid(it); b = m.getBoundingClientRect();
    var k = mvShare(m, b.left, b.top); mvSave(it, { x: k.x, y: k.y, d: d, c: null }); mvAfter();
  }
  function mvHome(it) { var a = PREF.mv && PREF.mv[mvKey()]; if (a) delete a[it.k]; savePref(); it.m.classList.remove('mv-free'); it.g.classList.remove('mv-h', 'mv-v', 'mv-flow'); applyLayout(); mvAfter(); }
  function mvArr(on) { // the tools can be dragged at once; a tap beside them ends it
    MV.arr = on; $('tools').classList.toggle('mv-arr', on); if (on) toast('Drag the tools where you want them.', 'Done', function () { mvArr(false); }, 6e5); else hideToast();
  }
  document.addEventListener('click', function (e) { if (e.target.classList && e.target.classList.contains('mv-on') && document.documentElement.classList.contains('mv-dragging')) e.stopPropagation(); }, true);
  mvApply();
  function mvReset() { // this layout's positions and sizes, on every kind of screen; the wheel too
    var tl = PREF.tl || 'rail'; if (window.QNUsage) QNUsage.layout('reset');
    if (PREF.mv) Object.keys(PREF.mv).forEach(function (k) { if (k.split('.')[0] === tl) delete PREF.mv[k]; });
    if (tl === 'wheel') delete PREF.wheelAt;
    delete PREF.mapBox;
    if (PREF.shelf && PREF.shelf.dev) Object.keys(PREF.shelf.dev).forEach(function (k) { if (k.split('.')[0] === tl) delete PREF.shelf.dev[k]; }); // (3.79) where the shelves were put and how wide (what is on them stays)
    savePref();
    mvItems().forEach(function (it) { it.m.classList.remove('mv-free'); it.g.classList.remove('mv-flow', 'mv-box', 'mv-h', 'mv-v'); });
    applyLayout();
  }

  // ---------- Zoom, navigator and turning ----------
  var NM_SHOW = [['all', 'All', 'as before'], ['mine', 'Only mine', 'names you gave; Sticky, Card, Sheet and Artboard 1 go'], ['pick', 'When picked', 'only on what is picked'], ['never', 'Never', 'an artboard is still picked and moved by its edge']];
  var NM_FAR = [['aside', 'Step aside', 'as before: the same size on the screen, cut or hidden without room'], ['short', 'Short', 'first letters where the whole name has no room'], ['page', 'Shrink with the page', 'smaller and larger as the page is']];
  function applyViewPrefs() {
    if (!S.canvas) return;
    S.canvas.viewOps.map(!!PREF.nav); S.canvas.viewOps.rotate(PREF.rotate !== false);
    $('rotState').textContent = PREF.rotate !== false ? 'On' : 'Off';
    window.QNPageMode = PREF.pageMode || 'auto';
    $('pageState').textContent = { auto: 'Phone upright', on: 'Always', off: 'Never (free canvas)' }[window.QNPageMode];
    $('lockState').textContent = S.canvas.viewOps.locked() ? 'On' : 'Off';
    $('namesState').textContent = NM_SHOW.filter(function (q) { return q[0] === nmP().show; })[0][1];
  }
  window.QNPageMode = PREF.pageMode || 'auto';
  // (3.98, #342) Names on the page: which ones show, and what they do when the page is zoomed out. On this device (PREF.names).
  function muP() { return Object.assign({ way: 'both', sw: 'head', fr: 'ghost' }, PREF.mapUse); } // (3.99, #343) the map
  function nmP() { return Object.assign({ show: 'all', far: 'aside' }, PREF.names); }
  function nmSet(k, v) { PREF.names = nmP(); PREF.names[k] = v; savePref(); if (S.canvas) S.canvas.ink().abNames(PREF.names); applyViewPrefs(); }
  function nmOff() { var c = $('nmCard'); if (c) c.remove(); }
  function nmCard() {
    nmOff(); var c = document.createElement('div'); c.id = 'nmCard'; c.className = 'td-card nm-card'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-label', 'Names on the page'); document.body.appendChild(c);
    var row = function (k, L) { return '<div class="nmr" role="group">' + L.map(function (q) { return '<button type="button" data-nk="' + k + '" data-v="' + q[0] + '" title="' + q[2] + '" aria-pressed="' + (nmP()[k] === q[0]) + '">' + q[1] + '</button>'; }).join('') + '</div>'; };
    c.innerHTML = '<div class="tdh"><b>Names on the page</b><button type="button" data-nk="x" aria-label="Close"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><p>Show</p>' + row('show', NM_SHOW) + '<p>Zoomed out</p>' + row('far', NM_FAR);
    c.addEventListener('click', function (e) {
      var b = e.target.closest('[data-nk]'); if (!b) return; if (b.dataset.nk === 'x') { nmOff(); return; }
      nmSet(b.dataset.nk, b.dataset.v); [].forEach.call(c.querySelectorAll('[data-nk=' + b.dataset.nk + ']'), function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    });
  }
  document.addEventListener('pointerdown', function (e) { if ($('nmCard') && e.target.closest('button, .card') && !e.target.closest('#nmCard')) nmOff(); }, true); // (it stays while the page is moved and zoomed, to see what it does)
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('nmCard')) { e.preventDefault(); nmOff(); } });
  function closeViewMenu() { $('viewMenu').classList.add('hidden'); $('zoomBtn').setAttribute('aria-expanded', 'false'); }
  $('zoomBtn').onclick = function () {
    var open = $('viewMenu').classList.contains('hidden');
    $('viewMenu').classList.toggle('hidden', !open); $('zoomBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  // (3.81, #290) View only: just the page. Fingers, pen, mouse and wheel move, zoom and turn it; nothing can be typed, drawn or picked.
  // From the zoom menu or a shake of the phone; Exit, another shake, Back or Esc leaves it. Closing the note ends it.
  function viewOnly(on) {
    on = !!on; if (on === !!S.vo || on && (S.view !== 'note' || !S.canvas)) return;
    S.vo = on;
    if (on) {
      closeMenu(); closeViewMenu(); closeTabList(); $('pop').classList.add('hidden');
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      showFmt(false); S.canvas.flush(); S.canvas.viewOnly(true);
    } else if (S.canvas) S.canvas.viewOnly(false, cvTool(PREF.tool));
    document.body.classList.toggle('view-only', on); $('voExit').classList.toggle('hidden', !on); $('voExit').classList.toggle('l', PREF.voSide === 'l');
  }
  // (3.87.1, #298) Exit sits in the top right corner; dragged over the middle it stays in the left one (PREF.voSide, on this device).
  (function () {
    var b = $('voExit'), d = null, skip = 0;
    b.onclick = function () { if (Date.now() - skip < 400) return; viewOnly(false); };
    b.addEventListener('pointerdown', function (e) { if (e.button > 0 || d) return; var r = b.getBoundingClientRect(); d = { id: e.pointerId, x: e.clientX, y: e.clientY, r: r, on: false }; try { b.setPointerCapture(e.pointerId); } catch (x) {} });
    b.addEventListener('pointermove', function (e) {
      if (!d || e.pointerId !== d.id) return; var dx = e.clientX - d.x, dy = e.clientY - d.y; if (!d.on && Math.hypot(dx, dy) < 9) return; d.on = true;
      dx = Math.max(8 - d.r.left, Math.min(innerWidth - 8 - d.r.right, dx)); dy = Math.max(4 - d.r.top, Math.min(innerHeight - 8 - d.r.bottom, dy)); b.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; d.dx = dx;
    });
    function end(e) {
      if (!d || e.pointerId !== d.id) return; var q = d; d = null; b.style.transform = ''; if (!q.on) { if (e.type === 'pointerup') setTimeout(function () { viewOnly(false); }, 140); return; } // (a browser can swallow the click just after a quick drag)
      skip = Date.now(); if (e.type !== 'pointerup') return;
      PREF.voSide = q.r.left + q.r.width / 2 + q.dx < innerWidth / 2 ? 'l' : 'r'; b.classList.toggle('l', PREF.voSide === 'l'); savePref();
    }
    b.addEventListener('pointerup', end); b.addEventListener('pointercancel', end);
  })();
  window.addEventListener('keydown', function (e) { // no key changes the note meanwhile
    if (!S.vo || !$('sheetBack').classList.contains('hidden')) return;
    if (e.key === 'Escape') { e.preventDefault(); viewOnly(false); }
    if (e.target !== $('voExit') || e.ctrlKey || e.metaKey) e.stopImmediatePropagation();
  }, true);
  ['paste', 'drop'].forEach(function (k) { window.addEventListener(k, function (e) { if (S.vo) { e.preventDefault(); e.stopImmediatePropagation(); } }, true); });
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.view === 'note' && S.canvas && S.canvas.viewOps.mapFull(false)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true); // (3.82)
  $('compass').onclick = function () { if (S.canvas) S.canvas.viewOps.straighten(); };
  $('viewMenu').addEventListener('click', function (e) {
    var b = e.target.closest('[data-v]'); if (!b || !S.canvas) return;
    var v = b.dataset.v, ops = S.canvas.viewOps;
    if (v === 'rot') { PREF.rotate = PREF.rotate === false; savePref(); applyViewPrefs(); return; }
    if (v === 'page') { var nx = { auto: 'off', off: 'on', on: 'auto' }; PREF.pageMode = nx[PREF.pageMode || 'auto']; savePref(); applyViewPrefs(); ops.followPref(); ops.actual(); return; }
    if (v === 'lock') { var lk = ops.lock(); applyViewPrefs(); closeViewMenu(); toast(lk ? 'Zoom and turn locked for this note: fingers only scroll.' : 'Zoom and turn unlocked.', null, null, 2500); return; }
    if (v === 'viewonly') { viewOnly(true); return; }
    if (v === 'names') { closeViewMenu(); nmCard(); return; } // (3.98, #342)
    if (v === 'area') { closeViewMenu(); ops.area(); toast('Drag across the part you want to zoom into', null, null, 2500); return; }
    ops[v]();
    if (v !== 'zoomIn' && v !== 'zoomOut') closeViewMenu();
  });
  document.addEventListener('pointerdown', function (e) {
    if (!$('viewMenu').classList.contains('hidden') && !e.target.closest('#viewMenu, #zoomBtn')) closeViewMenu();
  }, true);

  // ---------- Layers panel ----------
  function layersBtn() { var b = $('tools').querySelector('[data-act="layers"]'); if (b) b.setAttribute('aria-pressed', !$('layersPanel').classList.contains('hidden')); }
  function toggleLayers() { var p = $('layersPanel'); if (p.classList.contains('hidden')) oneCard('layers'); p.classList.toggle('hidden'); delete p.dataset.pk; if (!p.classList.contains('hidden')) renderLayers(); layersBtn(); }
  var LIC = {
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.1A10.4 10.4 0 0112 5c6.4 0 10 7 10 7a17 17 0 01-3.2 4.1M6.6 6.6A17 17 0 002 12s3.6 7 10 7a9.8 9.8 0 005.4-1.6M9.9 9.9a3 3 0 004.2 4.2"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
    unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 017.7-1.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    dup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>',
    merge: '<path d="M7 4v5a5 5 0 005 5h0a5 5 0 015 5v1M17 4v5a5 5 0 01-5 5M12 20v-6"/>',
    rename: '<path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/>', del: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'
  };
  function lic(name, attrs, label, cls) { return '<button type="button" class="lic' + (cls ? ' ' + cls : '') + '" ' + attrs + ' aria-label="' + label + '" title="' + label + '"><svg viewBox="0 0 24 24">' + LIC[name] + '</svg></button>'; }
  // Layers, like Affinity: tap a layer to draw on it, tap it again for its controls; tap and hold to pick several
  // (then group, hide, merge or delete them); hold and drag to move a layer, into a group or out of one.
  S.lsel = null; S.lopen = null; S.gclosed = {};
  function renderLayers(quick) {
    var p = $('layersPanel');
    clearTimeout(S.lthT);
    if (!S.canvas || p.classList.contains('hidden')) return;
    // (3.48.0, #175) Where the panel goes is worked out when it opens or the window or tool rail changes, not after every
    // tap in it: measuring the rail made the browser lay out the busy page again in the middle of each tap.
    var pk = [innerWidth, innerHeight, !!PREF.toolsLeft, document.documentElement.dataset.tl, $('tools').className].join('|');
    if (p.dataset.pk !== pk) {
      var rail = $('tools').querySelector('.tool-row').getBoundingClientRect();
      if (!rail.width) { var an = $('tools').querySelector('.tlx.anchor, .tl-pucks-r'); rail = an ? an.getBoundingClientRect() : { top: 70, left: innerWidth - 12, right: innerWidth - 12 }; if (rail.top > innerHeight - 300) rail = { top: 70, left: rail.left, right: rail.right }; }
      var wl = document.documentElement.dataset.tl === 'ws' && $('tools').querySelector('.tl-wslayers'); // (3.41.1, #122) Workspaces: Layers is alone on the right edge, so the panel opens beside that button
      p.style.maxHeight = '';
      if (wl) { var lr = wl.getBoundingClientRect(); if (lr.width) { p.style.bottom = ''; if (lr.bottom > innerHeight * 0.62) lr = { left: lr.left, right: lr.right, bottom: Math.max(60, lr.top - 16 - Math.round(innerHeight * 0.5)) }; /* (3.97) moved low: above it */ p.style.top = Math.round(lr.bottom + 8) + 'px'; p.style.right = Math.round(Math.max(8, Math.min(innerWidth - 8 - (p.offsetWidth || 200), innerWidth - lr.right))) + 'px'; p.style.left = 'auto'; p.style.maxHeight = Math.round(Math.max(160, Math.min(innerHeight * 0.66, innerHeight - lr.bottom - 20))) + 'px'; rail = null; } } // (3.41.3) Workspaces: the panel opens just under the Layers button
      if (rail && lies(rail)) { p.style.top = Math.round(rail.top > innerHeight / 2 ? Math.max(60, rail.top - 8 - innerHeight * 0.5) : rail.bottom + 8) + 'px'; p.style.right = '10px'; p.style.left = 'auto'; rail = null; } // (3.97, #331)
      if (rail) p.style.top = Math.round(rail.top) + 'px';
      if (!rail) { /* placed above */ } else if (PREF.toolsLeft) { p.style.left = Math.round(rail.right + 8) + 'px'; p.style.right = 'auto'; }
      else { p.style.right = Math.round(innerWidth - rail.left + 8) + 'px'; p.style.left = 'auto'; }
      (function () { // (3.41.4) the list stops above the zoom, navigator and ••• buttons and scrolls
        var top = parseFloat(p.style.top) || 0, lim = innerHeight - 10;
        ['#viewCtl', '.qn-modebtn', '.qn-scrollbtn', '.qn-spacebtn', '#menuFab'].forEach(function (q) { var e = document.querySelector(q); if (!e || e.classList.contains('hidden')) return; var r = e.getBoundingClientRect(); if (r.width && r.top > top + 80) lim = Math.min(lim, r.top - 10); });
        p.style.maxHeight = Math.round(Math.max(160, lim - top)) + 'px';
      })();
      p.dataset.pk = pk;
    }
    showOpts(false);
    var eng = S.canvas.ink(), list = eng.layers(), blends = window.QNInk.BLENDS, th = eng.layerThumbs(92, 52, quick), tc = S.canvas.textCounts ? S.canvas.textCounts() : {};
    // (3.44.6, #175) A picture that is the same as last time keeps its element (made again, a busy layer took about a
    // tenth of a second); a quick refresh (after a stroke) keeps a changed layer's picture until the pen rests about 1 s.
    // (3.48.0, #175) Each picture is shown as an image made from its drawing, not as a copy of every line in the page:
    // putting the panel together again then moves one element per layer, where the copies made the browser work out the
    // style and layout of every line of the note (all 1,320 on the busy note) after every tap in the panel. A layer with
    // pictures or live windows in it keeps the copy (an image can't show those).
    th = thumbImgs(th);
    var thPrev = S.lthPrev || {}, oldTh = {};
    Array.prototype.forEach.call(p.querySelectorAll('.lcard[data-id] > .lthumb > svg, .lcard[data-id] > .lthumb > img.lthimg'), function (e) { oldTh[e.parentNode.parentNode.getAttribute('data-id')] = e; });
    if (quick && eng.thumbsStale && eng.thumbsStale()) S.lthT = setTimeout(function again() { if (S.canvas && S.canvas.busy && S.canvas.busy()) { S.lthT = setTimeout(again, 400); return; } renderLayers(); }, 1000);
    var sel = S.lsel, html = '';
    if (sel) {
      var ids = Object.keys(sel), anyG = list.some(function (l) { return sel[l.id] && l.gid; });
      html += '<div class="lhead lselbar"><b>' + ids.length + ' selected</b>' + lic('close', 'data-lo="selcancel"', 'Done') + '</div>' +
        '<div class="lselacts">' +
        '<button type="button" data-lo="sgroup">Group</button>' +
        (anyG ? '<button type="button" data-lo="sungroup">Ungroup</button>' : '') +
        '<button type="button" data-lo="svis">Show/hide</button>' +
        '<button type="button" data-lo="smerge"' + (ids.length < 2 ? ' disabled' : '') + '>Merge</button>' +
        '<button type="button" data-lo="sdelete" class="danger">Delete</button></div>';
    } else html += '<div class="lhead"><b>Layers</b>' + lic('plus', 'data-lo="add"', 'Add a layer', 'ladd') + lic('close', 'data-lo="close"', 'Close') + '</div>';
    function card(l, i, inGroup) {
      var parts = [];
      if (l.n) parts.push(l.n + (l.n === 1 ? ' drawing' : ' drawings'));
      if (tc[l.id]) parts.push(tc[l.id] + ' text');
      if (!parts.length) parts.push('empty');
      if (l.op < 1) parts.push(Math.round(l.op * 100) + '%');
      if (l.blend !== 'normal') parts.push(l.blend);
      if (l.clip) parts.push('masked');
      var s = '<div class="lcard' + (l.active ? ' on' : '') + (l.vis ? '' : ' hid') + (inGroup ? ' ing' : '') + (sel && sel[l.id] ? ' picked' : '') + '" data-id="' + l.id + '" data-gid="' + (l.gid || '') + '">' +
        (sel ? '<span class="lpick">' + (sel[l.id] ? '✓' : '') + '</span>' : '') +
        '<div class="lthumb" title="' + esc(l.name + ' · ' + parts.join(' · ')) + '">' + (th[l.id] && oldTh[l.id] && thPrev[l.id] === th[l.id] ? '<i data-lthk="' + l.id + '"></i>' : th[l.id] || '') + '<b class="lname">' + esc(l.name) + '</b></div>' +
        (sel ? '' : '<span class="lvl">' + lic(l.vis ? 'eye' : 'eyeOff', 'data-lo="vis"', l.vis ? 'Hide' : 'Show', l.vis ? '' : 'off') +
          lic(l.lock ? 'lock' : 'unlock', 'data-lo="lock"', l.lock ? 'Unlock' : 'Lock', l.lock ? '' : 'off') + '</span>') + '</div>'; // (3.41.3) the name sits on the picture; eye over lock; the counts moved into the layer's settings
      if (!sel && l.active && S.lopen === l.id) s += '<div class="ltools" data-id="' + l.id + '"><small class="linfo">' + esc(parts.join(' · ')) + '</small>' +
        '<label class="lop">Opacity<input type="range" min="0" max="100" value="' + Math.round(l.op * 100) + '" data-lop><output>' + Math.round(l.op * 100) + '%</output></label>' +
        '<div class="lrow2"><select data-lblend aria-label="Blend">' + blends.map(function (b) { return '<option value="' + b + '"' + (b === l.blend ? ' selected' : '') + '>' + b.replace('-', ' ') + '</option>'; }).join('') + '</select>' +
        '<button type="button" class="lmask" data-lo="clip" aria-pressed="' + !!l.clip + '"' + (i === list.length - 1 ? ' disabled' : '') + ' title="Only show this layer where the layer below has paint">Mask</button></div>' +
        '<div class="lacts">' + lic('dup', 'data-lo="dup"', 'Duplicate') + lic('merge', 'data-lo="merge"' + (i === list.length - 1 ? ' disabled' : ''), 'Merge down') +
        lic('rename', 'data-lo="rename"', 'Rename') + lic('del', 'data-lo="delete"', 'Delete', 'danger') + '</div></div>';
      return s;
    }
    html += '<div class="llist">';
    for (var i = 0; i < list.length; i++) {
      var l = list[i];
      if (l.gid) {
        var gid = l.gid, members = [], j = i;
        while (j < list.length && list[j].gid === gid) { members.push(j); j++; }
        var allHid = members.every(function (k) { return !list[k].vis; }), allLock = members.every(function (k) { return list[k].lock; }), closed = !!S.gclosed[gid];
        html += '<div class="lgroup" data-gid="' + gid + '"><button type="button" class="lgtw" data-lo="gtoggle" aria-label="' + (closed ? 'Open group' : 'Close group') + '">' + (closed ? '▸' : '▾') + '</button>' +
          '<b data-lo="grename" title="Rename group">' + esc(l.gname || 'Group') + '</b><small>' + members.length + '</small>' +
          (sel ? '' : '<span class="lvl">' + lic(allHid ? 'eyeOff' : 'eye', 'data-lo="gvis"', allHid ? 'Show group' : 'Hide group', allHid ? 'off' : '') + lic(allLock ? 'lock' : 'unlock', 'data-lo="glock"', allLock ? 'Unlock group' : 'Lock group', allLock ? '' : 'off') + '</span>') + '</div>';
        if (!closed) members.forEach(function (k) { html += card(list[k], k, true); });
        i = j - 1;
      } else html += card(l, i, false);
    }
    // The background (3.23): two special layers under all the others, a grid and a texture. Tap one to choose.
    if (!sel && window.QNBg) {
      var B = window.QNBg.parse(S.cur && S.cur.page), GN = B.g && window.QNBg.GRIDS.filter(function (g) { return g[0] === B.g; })[0], TN = B.t && window.QNBg.TEXTURES.filter(function (t) { return t[0] === B.t; })[0];
      var bgCard = function (kind, name, sub, on, thumb) {
        return '<div class="lcard lbg' + (on ? '' : ' hid') + '" data-bg="' + kind + '"><div class="lthumb" title="' + name + ': ' + sub + '">' + thumb + '<b class="lname">' + name + (/^None/.test(sub) ? '' : ' · ' + sub) + '</b></div>' +
          '<span class="lvl">' + lic(on ? 'eye' : 'eyeOff', 'data-lo="bgvis" data-k="' + kind + '"', on ? 'Hide' : 'Show', on ? '' : 'off') + '</span></div>';
      };
      html += '<div class="lbgs"><small class="lbgh">Background</small>' +
        bgCard('g', 'Grid', GN ? GN[1] : 'None (tap to choose)', B.gv !== false && !!GN, GN ? bgThumb(B, 'g') : '') +
        bgCard('t', 'Texture', TN ? TN[1] : 'None (tap to choose)', B.tv !== false && !!TN, TN ? bgThumb(B, 't') : '') + '</div>';
    }
    html += '</div>' + (sel ? '' : '<p class="lhint">Tap a layer again for its settings. Hold to pick several; hold and drag to move it.</p>');
    p.innerHTML = html;
    Array.prototype.forEach.call(p.querySelectorAll('i[data-lthk]'), function (e) { e.parentNode.replaceChild(oldTh[e.getAttribute('data-lthk')], e); });
    S.lthPrev = th;
  }
  var thumbUrl = {}; // layer id -> { svg, ink, url, html }
  function thumbImgs(th) {
    var ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#222', out = {}, keep = {};
    Object.keys(th).forEach(function (id) {
      var svg = th[id], c = thumbUrl[id];
      if (c && c.svg === svg && c.ink === ink) { keep[id] = c; out[id] = c.html; return; } // unchanged (the usual case)
      if (!svg || /<image|<foreignObject/.test(svg) || !window.Blob || !window.URL || !URL.createObjectURL) { out[id] = svg; return; }
      {
        if (c) URL.revokeObjectURL(c.url);
        var txt = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/var\(--ink\)/g, ink);
        var m = /width="(\d+)" height="(\d+)"/.exec(svg) || [0, 92, 52];
        c = { svg: svg, ink: ink, url: URL.createObjectURL(new Blob([txt], { type: 'image/svg+xml' })) };
        c.html = '<img class="lthimg" alt="" width="' + m[1] + '" height="' + m[2] + '" src="' + c.url + '">';
      }
      keep[id] = c; out[id] = c.html;
    });
    Object.keys(thumbUrl).forEach(function (id) { if (!keep[id]) URL.revokeObjectURL(thumbUrl[id].url); });
    thumbUrl = keep;
    return out;
  }
  function bgThumb(B, kind) { // a little square of the grid (on the texture's colour) or of the texture
    var Q = window.QNBg, surf = Q.surfaceColour(B) || getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
    if (kind === 't') return '<span class="bgsw" style="background:' + surf + (B.t !== 'plain' ? ' url(' + Q.textureUrl(B.t, B.tc) + ') 0 0/96px' : '') + '"></span>';
    var C = Q.css(JSON.stringify({ g: B.g, gs: 0.6, go: B.go, gc: B.gc, t: B.t, tc: B.tc }), false);
    return '<span class="bgsw" style="background-color:' + (C.color || surf) + ';background-image:' + C.image.replace(/"/g, "&quot;") + ';background-size:' + C.size + '"></span>';
  }
  function setBg(change) { // change the note's background and show it
    var n = S.cur; if (!n || !S.canvas) return;
    var B = window.QNBg.parse(n.page); change(B);
    n.page = window.QNBg.stringify(B); S.canvas.setPage(n.page); touchNote(n);
    renderLayers();
  }
  function bgSheet(kind) {
    var Q = window.QNBg, B = Q.parse(S.cur && S.cur.page);
    var surf = Q.surfaceColour(B) || getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
    var sw = function (attr, list, cur, first) { return (first || '') + list.map(function (c) { return '<button type="button" class="swatch' + (cur === c ? ' on' : '') + '" ' + attr + '="' + c + '" style="background:' + c + '" aria-label="Colour ' + c + '"></button>'; }).join('') +
      '<button type="button" class="swatch custom" data-bgany="' + attr + '" data-cur="' + (cur || '') + '" aria-label="Any colour (opens Colours)"></button>'; }; // (3.79) the Colours card, not the browser's box
    var html;
    if (kind === 'g') {
      html = '<h2>Grid</h2><div class="bgpick">' + '<button type="button" class="bgt' + (!B.g ? ' on' : '') + '" data-bgg=""><span class="bgsw" style="background:' + surf + '"></span><small>None</small></button>' +
        Q.GRIDS.map(function (g) { var C = Q.css(JSON.stringify({ g: g[0], gs: 0.6, go: B.go, gc: B.gc, t: B.t, tc: B.tc }), Q.isDark(surf)); return '<button type="button" class="bgt' + (B.g === g[0] ? ' on' : '') + '" data-bgg="' + g[0] + '"><span class="bgsw" style="background-color:' + (C.color || surf) + ';background-image:' + C.image.replace(/"/g, "&quot;") + ';background-size:' + C.size + '"></span><small>' + g[1] + '</small></button>'; }).join('') + '</div>' +
        '<div class="osec">Line colour</div><div class="swatches">' + sw('data-bgc', ['#000000', '#5f6368', '#c0392b', '#d9822b', '#2b6cb0', '#2f855a', '#7e57c2', '#e91e63', '#00796b', '#ffffff'], B.gc, '<button type="button" class="ochip' + (!B.gc ? ' on' : '') + '" data-bgc="">Auto</button>') + '</div>' +
        '<label class="op">Size <input type="range" min="25" max="400" value="' + Math.round((B.gs || 1) * 100) + '" data-bgs></label>' +
        '<label class="op">Strength <input type="range" min="4" max="60" value="' + Math.round((B.go == null ? 0.18 : B.go) * 100) + '" data-bgo></label>';
    } else {
      html = '<h2>Texture</h2><div class="bgpick">' + '<button type="button" class="bgt' + (!B.t ? ' on' : '') + '" data-bgt=""><span class="bgsw" style="background:var(--paper)"></span><small>None (theme)</small></button>' +
        Q.TEXTURES.map(function (t) { return '<button type="button" class="bgt' + (B.t === t[0] ? ' on' : '') + '" data-bgt="' + t[0] + '"><span class="bgsw" style="background:' + (t[0] === B.t && B.tc ? B.tc : t[2]) + (t[0] !== 'plain' ? ' url(' + Q.textureUrl(t[0], t[0] === B.t ? B.tc : '') + ') 0 0/96px' : '') + '"></span><small>' + t[1] + '</small></button>'; }).join('') + '</div>' +
        '<div class="osec">Colour</div><div class="swatches">' + sw('data-bgtc', Q.COLOURS, B.tc, '<button type="button" class="ochip' + (!B.tc ? ' on' : '') + '" data-bgtc="">Its own</button>') + '</div>' +
        '<label class="op">Size <input type="range" min="25" max="400" value="' + Math.round((B.ts || 1) * 100) + '" data-bgts></label>';
    }
    openSheet(html + '<div class="row"><button type="button" class="primary" data-act="close">Done</button></div>', function (act, b) {});
    var sh = $('sheet');
    sh.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'close') return closeSheet();
      var d = b.dataset;
      if (d.bgany) { var line = d.bgany === 'data-bgc', cv = d.cur; colourPop(b, { k: d.bgany, get: function () { return cv || '#888888'; }, set: function (c) { if (c === 'ink') c = cpHex('ink'); cv = c; b.style.background = c; setBg(function (B) { if (line) B.gc = c; else { B.tc = c; if (!B.t) B.t = 'plain'; } }); } }); return; } // (3.79)
      if (d.bgg != null) setBg(function (B) { if (d.bgg) { B.g = d.bgg; delete B.gv; } else delete B.g; });
      else if (d.bgc != null) setBg(function (B) { if (d.bgc) B.gc = d.bgc; else delete B.gc; });
      else if (d.bgt != null) setBg(function (B) { if (d.bgt) { B.t = d.bgt; delete B.tv; } else { delete B.t; delete B.tc; } if (d.bgt === 'plain' && !B.tc) B.tc = '#f6f3ea'; });
      else if (d.bgtc != null) setBg(function (B) { if (d.bgtc) { B.tc = d.bgtc; if (!B.t) B.t = 'plain'; } else delete B.tc; });
      else return;
      var grp = b.closest('.bgpick, .swatches'); if (grp) grp.querySelectorAll('.on').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on');
    };
    sh.oninput = function (e) {
      var t = e.target, v = +t.value / 100;
      if (t.hasAttribute('data-bgs')) setBg(function (B) { B.gs = v; });
      if (t.hasAttribute('data-bgo')) setBg(function (B) { B.go = v; });
      if (t.hasAttribute('data-bgts')) setBg(function (B) { B.ts = v; });
    };
  }
  $('layersPanel').addEventListener('click', function (e) {
    if (Date.now() - (S.lheldAt || 0) < 400) return; // the end of a hold, not a tap
    var b = e.target.closest('[data-lo]'), eng = S.canvas && S.canvas.ink(); if (!eng) return;
    var cardEl = e.target.closest('.lcard');
    if (b && b.dataset.lo === 'bgvis') { var k = b.dataset.k; setBg(function (B) { var key = k + 'v'; if (B[key] === false) delete B[key]; else B[key] = false; }); return; }
    if (cardEl && cardEl.dataset.bg) { bgSheet(cardEl.dataset.bg); return; }
    if (!b && cardEl) { // a tap on a layer
      var cid = cardEl.dataset.id;
      if (S.lsel) { if (S.lsel[cid]) delete S.lsel[cid]; else S.lsel[cid] = true; if (!Object.keys(S.lsel).length) S.lsel = null; return renderLayers(); }
      var isActive = eng.layers().some(function (l) { return l.id === cid && l.active; });
      if (isActive) S.lopen = S.lopen === cid ? null : cid; else { eng.layerOp('active', cid); S.lopen = null; }
      return renderLayers();
    }
    if (!b) return;
    var op = b.dataset.lo, row = b.closest('[data-id]'), id = row && row.dataset.id, grp = b.closest('[data-gid]'), gid = grp && grp.dataset.gid;
    var members = function () { return eng.layers().filter(function (l) { return l.gid === gid; }).map(function (l) { return l.id; }); };
    if (op === 'close') { $('layersPanel').classList.add('hidden'); layersBtn(); return; }
    if (op === 'add') { eng.layerOp('add', eng.layers().filter(function (l) { return l.active; })[0].id); return renderLayers(); }
    if (op === 'selcancel') { S.lsel = null; return renderLayers(); }
    if (op === 'gtoggle') { S.gclosed[gid] = !S.gclosed[gid]; return renderLayers(); }
    if (op === 'gvis') { eng.layersOp('vis', members()); return renderLayers(); }
    if (op === 'glock') { eng.layersOp('lock', members()); return renderLayers(); }
    if (op === 'grename' || op === 'sgroup') {
      var ids = op === 'sgroup' ? Object.keys(S.lsel || {}) : members();
      var ngroups = {}; eng.layers().forEach(function (l) { if (l.gid) ngroups[l.gid] = 1; });
      var cur = op === 'sgroup' ? 'Group ' + (Object.keys(ngroups).length + 1) : (eng.layers().filter(function (l) { return l.gid === gid; })[0] || {}).gname;
      openSheet('<form><h2>' + (op === 'sgroup' ? 'Group these layers' : 'Rename group') + '</h2><input type="text" name="nm" value="' + esc(cur || 'Group') + '" maxlength="40" required><div class="row"><button class="primary" type="submit">' + (op === 'sgroup' ? 'Group' : 'Rename') + '</button><button type="button" data-act="close">Cancel</button></div></form>',
        null, function (ev) { eng.layersOp(op === 'sgroup' ? 'group' : 'gname', ids, ev.target.nm.value); if (op === 'sgroup') S.lsel = null; closeSheet(); renderLayers(); });
      return;
    }
    if (op === 'sungroup') { eng.layersOp('ungroup', Object.keys(S.lsel)); S.lsel = null; return renderLayers(); }
    if (op === 'svis') { eng.layersOp('vis', Object.keys(S.lsel)); return renderLayers(); }
    if (op === 'smerge') { eng.layersOp('merge', Object.keys(S.lsel)); S.lsel = null; return renderLayers(); }
    if (op === 'sdelete') {
      var del = Object.keys(S.lsel);
      openSheet('<h2>Delete ' + del.length + (del.length === 1 ? ' layer' : ' layers') + '?</h2><p>Everything drawn on them goes too; their text moves to the bottom layer. Undo brings it back.</p><div class="row"><button class="primary danger" type="button" data-act="del">Delete</button><button type="button" data-act="close">Cancel</button></div>',
        function (act) { if (act === 'del') { eng.layersOp('delete', del); S.lsel = null; closeSheet(); renderLayers(); } });
      return;
    }
    if (op === 'rename') {
      var curL = eng.layers().filter(function (l) { return l.id === id; })[0];
      openSheet('<form><h2>Rename layer</h2><input type="text" name="nm" value="' + esc(curL.name) + '" maxlength="40" required><div class="row"><button class="primary" type="submit">Rename</button><button type="button" data-act="close">Cancel</button></div></form>',
        null, function (ev) { eng.layerOp('name', id, ev.target.nm.value); closeSheet(); renderLayers(); });
      return;
    }
    if (op === 'delete' && eng.layers().filter(function (l) { return l.id === id; })[0].n && !confirmLayerDelete(id)) return;
    eng.layerOp(op, id); renderLayers();
  });
  // Hold a layer: pick it (and then others with a tap); hold and drag: move it, into or out of a group.
  (function () {
    var hold = null, P = $('layersPanel');
    P.addEventListener('pointerdown', function (e) {
      var c = e.target.closest('.lcard'); if (!c || e.target.closest('[data-lo]') || S.lsel) return;
      hold = { id: c.dataset.id, el: c, x: e.clientX, y: e.clientY, pid: e.pointerId, on: false, drag: false };
      hold.timer = setTimeout(function () {
        if (!hold) return;
        hold.on = true; c.classList.add('held');
        try { P.setPointerCapture(hold.pid); } catch (x) {}
        if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {}
      }, 420);
    });
    P.addEventListener('pointermove', function (e) {
      if (!hold || e.pointerId !== hold.pid) return;
      var dx = e.clientX - hold.x, dy = e.clientY - hold.y;
      if (!hold.on) { if (Math.abs(dx) + Math.abs(dy) > 10) { clearTimeout(hold.timer); hold = null; } return; } // a scroll, not a hold
      e.preventDefault();
      if (!hold.drag && Math.abs(dy) > 6) { hold.drag = true; dragEl = hold.el; hold.el.classList.add('dragging'); }
      if (hold.drag) {
        hold.el.style.transform = 'translateY(' + dy + 'px)'; markDrop(e.clientY);
        var pr = P.getBoundingClientRect(); // (3.41.4) near the top or bottom of the list: it scrolls along, so a layer can be dragged far
        if (e.clientY > pr.bottom - 36) P.scrollTop += 10; else if (e.clientY < pr.top + 36) P.scrollTop -= 10;
      }
    });
    P.addEventListener('touchmove', function (e) { if (hold && hold.on && e.cancelable) e.preventDefault(); }, { passive: false }); // once held, the finger moves the layer, not the list
    var dragEl = null;
    function rows() { return Array.prototype.slice.call(P.querySelectorAll('.llist > .lcard, .llist > .lgroup')).filter(function (r) { return r !== dragEl; }); }
    function target(y) { // where it would land: before which row, and in which group
      var rs = rows(), before = null;
      for (var i = 0; i < rs.length; i++) { var r = rs[i].getBoundingClientRect(); if (y < r.top + r.height / 2) { before = rs[i]; break; } }
      var gid = before && before.classList.contains('lcard') ? before.dataset.gid : '';
      return { before: before, gid: gid };
    }
    function markDrop(y) {
      P.querySelectorAll('.dropline').forEach(function (d) { d.classList.remove('dropline', 'after'); });
      var t = target(y);
      if (t.before) t.before.classList.add('dropline'); else { var rs = rows(); if (rs.length) rs[rs.length - 1].classList.add('dropline', 'after'); }
    }
    function end(e) {
      if (!hold || e.pointerId !== hold.pid) return;
      clearTimeout(hold.timer);
      var h = hold; hold = null;
      if (!h.on) return;
      S.lheldAt = Date.now();
      h.el.classList.remove('held', 'dragging'); h.el.style.transform = '';
      var eng = S.canvas && S.canvas.ink(); if (!eng) return;
      if (!h.drag) { S.lsel = {}; S.lsel[h.id] = true; S.lopen = null; return renderLayers(); } // picking
      var t = target(e.clientY); dragEl = null;
      var list = eng.layers(), order = list.map(function (l) { return l.id; }).filter(function (x) { return x !== h.id; });
      // Visual order is top first: count the layers above the drop point, then turn it into a place counted from the bottom.
      var above;
      if (!t.before) above = order.length;
      else if (t.before.classList.contains('lgroup')) { var fm = list.filter(function (l) { return l.gid === t.before.dataset.gid && l.id !== h.id; })[0]; above = fm ? order.indexOf(fm.id) : order.length; }
      else above = order.indexOf(t.before.dataset.id);
      var gname = t.gid ? (list.filter(function (l) { return l.gid === t.gid; })[0] || {}).gname : null;
      eng.moveLayer(h.id, order.length - above, t.gid || null, gname);
      renderLayers();
    }
    P.addEventListener('pointerup', end);
    P.addEventListener('pointercancel', end);
  })();
  function confirmLayerDelete(id) {
    var eng = S.canvas.ink();
    openSheet('<h2>Delete this layer?</h2><p>Everything drawn on it goes too. Undo brings it back.</p><div class="row"><button class="primary danger" type="button" data-act="del">Delete layer</button><button type="button" data-act="close">Cancel</button></div>',
      function (act) { if (act === 'del') { eng.layerOp('delete', id); closeSheet(); renderLayers(); } });
    return false;
  }
  $('layersPanel').addEventListener('input', function (e) {
    var row = e.target.closest('[data-id]'); if (!row || !S.canvas) return;
    if (e.target.dataset.lop != null) { S.canvas.ink().layerOp('op', row.dataset.id, +e.target.value / 100); var out = e.target.parentNode.querySelector('output'); if (out) out.textContent = e.target.value + '%'; }
  });
  $('layersPanel').addEventListener('change', function (e) {
    var row = e.target.closest('[data-id]'); if (!row || !S.canvas) return;
    var eng = S.canvas.ink(), id = row.dataset.id;
    if (e.target.dataset.lop != null) eng.layerOp('opdone', id, +e.target.value / 100);
    if (e.target.dataset.lblend != null) eng.layerOp('blend', id, e.target.value);
    renderLayers();
  });

  // ---------- History panel (3.51, #141) ----------
  // Every step of the open note, oldest at the top; a tap goes straight to that step (undo and redo work as before).
  // Steps undone and then replaced by something new stay as a side branch under the step they leave from; saved points
  // (☆) keep a step by name, even when it is older than the 200 steps kept. All of it lasts while the note is open, on
  // this device only: nothing of it is saved in the note. The steps' names are worked out when the panel shows them.
  var HP = { rows: [], open: {}, t: 0 };
  function histTime(at) {
    if (!at) return '';
    var s = Math.round((Date.now() - at) / 1000);
    if (s < 50) return 'now'; if (s < 3600) return Math.round(s / 60) + ' min';
    var d = new Date(at); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function histSoon() { // after a stroke, once the pen has rested: never while drawing
    if ($('histPanel').classList.contains('hidden')) return;
    clearTimeout(HP.t); HP.t = setTimeout(function () { if (S.canvas && S.canvas.busy && S.canvas.busy()) return histSoon(); renderHist(); }, 250);
  }
  function renderHist() {
    var p = $('histPanel'); if (p.classList.contains('hidden')) return;
    if (!S.canvas || !S.canvas.histTree || S.view !== 'note') { p.classList.add('hidden'); histBtn(); return; }
    var T = S.canvas.histTree(), rows = HP.rows = [], pinOf = new Map(), placed = new Set();
    T.pins.forEach(function (x) { pinOf.set(x.s, x.name); });
    function row(s, prev, cls, depth) {
      var i = rows.push(s) - 1, nm = pinOf.get(s); if (nm != null) placed.add(s);
      return '<li class="hrow' + (cls || '') + '"' + (depth ? ' style="--hd:' + depth + '"' : '') + '><button type="button" data-hr="' + i + '"><span>' + esc(S.canvas.stepLabel(s, prev)) + '</span><small>' + histTime(s.at) + '</small></button>' +
        '<button type="button" class="hpin' + (nm != null ? ' on' : '') + '" data-hp="' + i + '" aria-label="' + (nm != null ? 'Saved point: ' + esc(nm) + ' (rename or remove)' : 'Save this step as a point') + '" title="' + (nm != null ? esc(nm) : 'Save this step') + '">' + (nm != null ? '★ <em>' + esc(nm) + '</em>' : '☆') + '</button></li>';
    }
    function branchesAt(s, depth) {
      var h = '';
      T.branches.forEach(function (b, bi) {
        if (b.from !== s) return;
        var key = 'b' + bi + ':' + (b.steps[0] && b.steps[0].at), on = !!HP.open[key];
        h += '<li class="hfork" style="--hd:' + (depth + 1) + '"><button type="button" data-hb="' + esc(key) + '" aria-expanded="' + on + '">' + (on ? '▾' : '▸') + ' Side branch · ' + b.steps.length + (b.steps.length === 1 ? ' step' : ' steps') + '</button></li>';
        if (on) b.steps.forEach(function (st, k) { h += row(st, k ? b.steps[k - 1] : b.from, ' side', depth + 1); });
      });
      return h;
    }
    var list = '', all = T.past.concat(T.ahead);
    all.forEach(function (s, i) {
      list += row(s, all[i - 1], i === T.past.length - 1 ? ' cur' : i >= T.past.length ? ' ahead' : '', 0);
      list += branchesAt(s, 0);
    });
    var loose = T.pins.filter(function (x) { return !placed.has(x.s); });
    var head = '<div class="lhead"><b>History</b><button type="button" class="lic" data-hact="pin" aria-label="Save this point" title="Save this point">☆</button><button type="button" class="lic" data-hact="close" aria-label="Close" title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
    var savedH = loose.length ? '<div class="hsec">Saved points</div><ol class="hlist">' + loose.map(function (x) { return row(x.s, null, ' saved', 0).replace('<span>Opened</span>', '<span>' + esc(x.name) + '</span>'); }).join('') + '</ol>' : '';
    var keep = p.scrollTop, atEnd = p.scrollTop + p.clientHeight >= p.scrollHeight - 8;
    p.innerHTML = head + savedH + '<ol class="hlist">' + list + '</ol><p class="hhint">Tap a step to go straight to it. Undo and redo still work. Drawing after going back keeps the later steps as a side branch. ☆ saves a step by name. History lasts while the note is open.</p>';
    if (!HP.shown) { HP.shown = true; var c = p.querySelector('.hrow.cur'); if (c) c.scrollIntoView({ block: 'center' }); } else p.scrollTop = atEnd ? p.scrollHeight : keep;
  }
  function histBtn() { $('histBtn').setAttribute('aria-pressed', !$('histPanel').classList.contains('hidden')); }
  function toggleHist(on) {
    var p = $('histPanel'); if (on == null) on = p.classList.contains('hidden');
    if (on && p.classList.contains('hidden')) oneCard('hist');
    p.classList.toggle('hidden', !on); HP.shown = false; histBtn();
    if (on) renderHist();
  }
  function histPinSheet(s, name) {
    var n = (S.canvas.histTree().pins.length || 0) + 1;
    openSheet('<form><h2>' + (name == null ? 'Save this point' : 'Saved point') + '</h2><p>A name for this step. It stays in History while the note is open, even after many more steps.</p>' +
      '<input type="text" name="hn" value="' + esc(name == null ? 'Point ' + n : name) + '" maxlength="40" autocapitalize="sentences" required autofocus><div class="err"></div>' +
      '<div class="row"><button class="primary" type="submit">Save</button>' + (name != null ? '<button type="button" data-act="hunpin">Remove</button>' : '') + '<button type="button" data-act="close">Cancel</button></div></form>',
      function (act) { if (act === 'hunpin') { S.canvas.pinName(s, ''); closeSheet(); renderHist(); } },
      function (e) {
        var nm = e.target.hn.value.trim().replace(/\s+/g, ' '); if (!nm) return sheetError('Type a name.');
        if (s) S.canvas.pinName(s, nm); else S.canvas.pinNow(nm);
        closeSheet(); renderHist();
      });
  }
  $('histBtn').onclick = function () { toggleHist(); };
  $('histPanel').addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  $('histPanel').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || !S.canvas) return;
    if (b.dataset.hact === 'close') return toggleHist(false);
    if (b.dataset.hact === 'pin') return histPinSheet(null, null);
    if (b.dataset.hb) { HP.open[b.dataset.hb] = !HP.open[b.dataset.hb]; return renderHist(); }
    if (b.dataset.hp != null) { var sp = HP.rows[+b.dataset.hp], nm = null; S.canvas.histTree().pins.forEach(function (x) { if (x.s === sp) nm = x.name; }); return histPinSheet(sp, nm); }
    if (b.dataset.hr != null) { var s = HP.rows[+b.dataset.hr]; if (s && S.canvas.jumpTo(s)) renderHist(); }
  });

  // ---------- Names on hover (3.41.3, #136; one label for everything from 3.44.1, #193) ----------
  // A pen held over a button sends hover events but never shows the browser's own title text, so the tools and panels
  // got no name. This label shows the name, and under it the longer description (the button's title). It reacts to a
  // hovering pen (and a mouse on a tablet or phone; on a computer the browser shows its own), never to a finger, and
  // only on these panels, never on the page being drawn on.
  // (3.44.1, #193) Hand wobble: the label waits a moment (260 ms) before it shows; a pointer within 16 px of the button
  // still counts as on it; and it only goes 320 ms after the pointer has really left, so a slip onto the gap between
  // two buttons neither cancels nor restarts it. It counts how many hover events arrive (speed log, perf.js).
  (function () {
    var tip = document.createElement('div'); tip.className = 'inktip hidden'; tip.setAttribute('aria-hidden', 'true');
    tip.style.cssText = 'position:fixed;z-index:210;left:0;top:0;';
    var nm = document.createElement('b'), ds = document.createElement('span'); tip.appendChild(nm); tip.appendChild(ds); document.body.appendChild(tip);
    var SEL = 'button, [role="button"], input[type="range"], .swatch, [data-tip]';
    var SCOPE = '#pickBar, #tools, #penOpts, #penQuick, #toolQuick, #layersPanel, #histPanel, #noteMenu, #fmtBar, #topChrome, #topBar, #tabBar, #tabList, #viewCtl, #menuFab, .tl-wspop, .tl-wheel, .tl-puck, .tl-radial, .inkbar, .pkbar, .selbar, .linkbar, .qn-bugview, #editorView header';
    var on = null, pend = null, dwellT = 0, hideT = 0, px = -1, py = -1, DWELL = 260, GRACE = 320, WOB = 16;
    function nameOf(b) {
      var al = (b.getAttribute('aria-label') || '').trim(), ti = (b.getAttribute('title') || '').trim(), dt = (b.getAttribute('data-tip') || '').trim();
      if (!al && !ti && !dt && b.classList.contains('swatch')) al = 'Colour';
      var name = dt || al || ti;
      return [name, ti && ti !== name ? ti : ''];
    }
    function near(b) { var r = b.getBoundingClientRect(); return px >= r.left - WOB && px <= r.right + WOB && py >= r.top - WOB && py <= r.bottom + WOB; }
    function hide() { clearTimeout(dwellT); clearTimeout(hideT); hideT = 0; on = null; pend = null; tip.classList.add('hidden'); }
    function ownLabelShown() { var o = document.querySelectorAll('.inktip:not(.hidden)'); for (var i = 0; i < o.length; i++) if (o[i] !== tip) return true; return false; }
    function show(b) {
      var t = nameOf(b); if (!t[0] || b.dataset.sharr || b.id === 'tabCnt' && tabListOpen()) return hide(); // (3.79) an arrow shows the shelf itself
      if (b.dataset.tip && ownLabelShown()) return; // the selection icons have a label of their own
      on = b; pend = null;
      nm.textContent = t[0].length > 90 ? t[0].slice(0, 87) + '…' : t[0]; ds.textContent = t[1].length > 150 ? t[1].slice(0, 147) + '…' : t[1];
      tip.classList.remove('hidden'); put(b);
      if (window.QNPerf) QNPerf.count('tipShown'); if (window.QNUsage) QNUsage.layout('names:hover');
    }
    function put(b) { // beside a tool on a side bar, beside a quick panel, else above (or under) the button
      var r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight, sb = b.closest('.mv-on') || b, side = !!b.closest('#tools, .tl-wscol, .tl-wslayers') && !lies(sb.getBoundingClientRect()), beside = !!b.closest('#penQuick, #toolQuick'), x, y;
      if (side) { x = r.left + r.width / 2 < innerWidth / 2 ? r.right + 8 : r.left - w - 8; y = r.top + r.height / 2 - h / 2; }
      else if (beside) { x = r.right + 10; y = r.top + r.height / 2 - h / 2; }
      else { x = r.left + r.width / 2 - w / 2; y = r.top - h - 8; if (y < 4) y = r.bottom + 8; if (sb !== b && b.closest('#tools')) { var br = sb.getBoundingClientRect(); y = br.top > innerHeight / 2 ? br.bottom + 5 : br.top - h - 5; if (y + h > innerHeight - 4) y = br.top - h - (shOn() && barsP().shelf !== 'stand' ? 66 : 5); } } // (3.97) a lying bar: on the side where its shelf isn't
      tip.style.left = Math.round(Math.max(6, Math.min(innerWidth - w - 6, x))) + 'px'; tip.style.top = Math.round(Math.max(4, Math.min(innerHeight - h - 4, y))) + 'px';
    }
    // (3.62, B2) A name on tap, for every device: some tablets send no hover from the pen to the browser, so the names above
    // never show there. A quick tap (not a hold or a drag) on a tool, a quick panel or a top-bar button shows its name beside it
    // for about a second. Settings › Tool names turns it off; the default is on where the screen is touched. Taken at the
    // moment the finger lifts (the bar may rebuild itself when the tool changes), and it costs one class test per tap.
    var tapT = 0, tapD = null, TAPMS = 1100;
    window.tapNamesOn = function () { return PREF.tapNames != null ? !!PREF.tapNames : !!(window.matchMedia && matchMedia('(any-pointer: coarse)').matches); };
    function tapOk(b) { return !!b && b.id !== 'tabCnt' && !b.closest('.tabbar.pins') && ((!!b.closest('#tools') && !b.closest('#penOpts, .tl-colpop')) || !!b.closest('#toolQuick, #penQuick, #topChrome, #viewCtl, #menuFab')); }
    document.addEventListener('pointerdown', function (e) {
      tapD = null; if (e.pointerType === 'mouse' || !window.tapNamesOn()) return;
      var b = e.target.closest && e.target.closest(SEL); if (tapOk(b)) tapD = { b: b, id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
    }, { passive: true, capture: true });
    document.addEventListener('pointerup', function (e) {
      var d = tapD; tapD = null; if (!d || e.pointerId !== d.id || e.timeStamp - d.t > 450 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
      var t = nameOf(d.b); if (!t[0]) return;
      hide(); nm.textContent = t[0].length > 60 ? t[0].slice(0, 57) + '…' : t[0]; ds.textContent = '';
      tip.classList.remove('hidden'); put(d.b);
      clearTimeout(tapT); tapT = setTimeout(function () { tip.classList.add('hidden'); }, TAPMS);
      if (window.QNPerf) QNPerf.count('tapName'); if (window.QNUsage) QNUsage.layout('names:tap');
    }, { passive: true, capture: true });
    document.addEventListener('pointercancel', function () { tapD = null; }, { passive: true, capture: true });
    // (3.77, #276) The picked-notes bar has icons only: hold one and its name shows; lifting then does nothing.
    var pbT = 0, pbOn = false, pb = document.querySelector('#pickBar');
    if (pb) {
      pb.addEventListener('pointerdown', function (e) {
        var b = e.target.closest('button'); pbOn = false; clearTimeout(pbT); if (!b || e.pointerType === 'mouse') return;
        pbT = setTimeout(function () { var t = nameOf(b); pbOn = true; nm.textContent = t[0]; ds.textContent = b.disabled ? 'Pick two or more notes' : ''; tip.classList.remove('hidden'); put(b); }, 450);
      });
      ['pointerup', 'pointercancel'].forEach(function (k) { pb.addEventListener(k, function () { clearTimeout(pbT); if (pbOn) { clearTimeout(tapT); tapT = setTimeout(function () { tip.classList.add('hidden'); }, 900); setTimeout(function () { pbOn = false; }, 60); } }); });
      pb.addEventListener('click', function (e) { if (pbOn) { pbOn = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
      pb.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
    // (3.79) The shelves have icons only: hold a button and its name shows; lifting then does nothing.
    var shT = 0, shB = null, shAt = null, sc = $('penOpts');
    sc.addEventListener('pointerdown', function (e) {
      shB = null; clearTimeout(shT); if (!sc.classList.contains('shv') || sc.classList.contains('edit') || e.pointerType === 'mouse') return;
      var b = e.target.closest('.shbd button, .shbd label'); if (!b || b.dataset.rp) return; shAt = [e.clientX, e.clientY];
      shT = setTimeout(function () { var t = b.dataset.nm ? [b.dataset.nm, 'Drag to change it, or tap for a slider'] : nameOf(b); if (!t[0]) return; shB = b; nm.textContent = t[0]; ds.textContent = t[1].length > 150 ? t[1].slice(0, 147) + '…' : t[1]; tip.classList.remove('hidden'); put(b); if (window.QNUsage) QNUsage.layout('names:hold'); }, 450);
    });
    sc.addEventListener('pointermove', function (e) { if (shAt && Math.hypot(e.clientX - shAt[0], e.clientY - shAt[1]) > 9) clearTimeout(shT); });
    ['pointerup', 'pointercancel'].forEach(function (k) { sc.addEventListener(k, function () { clearTimeout(shT); shAt = null; if (shB) { clearTimeout(tapT); tapT = setTimeout(function () { tip.classList.add('hidden'); }, 900); setTimeout(function () { shB = null; }, 60); } }); });
    sc.addEventListener('click', function (e) { if (shB) { shB = null; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    sc.addEventListener('contextmenu', function (e) { if (sc.classList.contains('shv')) e.preventDefault(); });
    function recheck() { // gone only when the pointer has really left, for a moment
      if (pend && !near(pend)) { pend = null; clearTimeout(dwellT); }
      if (on && !near(on)) { if (!hideT) hideT = setTimeout(function () { hideT = 0; if (on && !near(on)) hide(); }, GRACE); }
      else if (hideT) { clearTimeout(hideT); hideT = 0; }
    }
    function over(e) {
      var pt = e.pointerType;
      if (pt === 'touch' || (pt === 'mouse' && !matchMedia('(any-pointer: coarse)').matches) || (e.buttons & 1)) return;
      px = e.clientX; py = e.clientY;
      var b = e.target.closest && e.target.closest(SEL);
      if (b && !b.closest(SCOPE)) b = null;
      if (!b) { if (on || pend) recheck(); return; }
      if (window.QNPerf) QNPerf.count(pt === 'pen' ? 'hoverPen' : 'hoverMouse');
      if (b === on) { recheck(); return; }          // a wobble on the same button changes nothing
      if (on) { clearTimeout(hideT); hideT = 0; show(b); return; } // a label is up: the next button's follows at once
      if (b === pend) return;
      pend = b; clearTimeout(dwellT);
      dwellT = setTimeout(function () { var p = pend; pend = null; if (p && p.isConnected && near(p)) show(p); }, DWELL);
    }
    // Moves are watched on the panels only (some pens send hover only as moves), never on the page being drawn on.
    ['#tools', '#penOpts', '#toolQuick', '#penQuick', '#layersPanel', '#histPanel', '#topChrome', '#fmtBar', '#viewCtl', '#menuFab', '#noteMenu', '#tabBar'].forEach(function (q) {
      var e = document.querySelector(q); if (e) e.addEventListener('pointermove', over, { passive: true });
    });
    document.addEventListener('pointerover', over, { passive: true, capture: true });
    document.addEventListener('pointerout', function (e) { if (e.pointerType !== 'touch' && !e.relatedTarget) hide(); }, { passive: true, capture: true }); // the pen went out of range
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('scroll', hide, true);
  })();

  // ---------- Formatting bar ----------
  // (3.79) While the Text tool's shelves show, they hold all of the bar: the bar stays away (on a phone the primary lies above the keys instead).
  function fmtShelf() {
    var off = !!S.typing && shOn() && PREF.tool === 'type' && !S.cardAct && $('tools').classList.contains('opts');
    if ($('fmtBar').classList.contains('shoff') !== off) { $('fmtBar').classList.toggle('shoff', off); placeFmt(); }
    document.documentElement.classList.toggle('sh-row', off && palPhone());
  }
  function showFmt(on) {
    var was = S.typing; S.typing = on; fmtShelf();
    $('fmtBar').classList.toggle('hidden', !on);
    $('menuFab').classList.toggle('lift', on); $('noteMenu').classList.toggle('lift', on); $('penQuick').classList.toggle('lift', on); $('toolQuick').classList.toggle('lift', on);
    $('viewCtl').classList.toggle('lift', on); $('viewMenu').classList.toggle('lift', on);
    if (!on) $('pop').classList.add('hidden');
    placeFmt();
    if (!!was !== !!on && shOn() && SH.map && SH.t === 'type' && $('tools').classList.contains('opts')) { if (on) setTool('type'); else { SH.open = 0; shRender(); } } // the shelves show what is on in the box now
  }
  function placeFmt() { // keep the bar just above the on-screen keyboard
    var vv = window.visualViewport;
    var off = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    $('fmtBar').style.bottom = off + 'px';
    var fb = $('fmtBar'), x = 0; if (!fb.classList.contains('hidden')) { var cs = getComputedStyle(fb); x = Math.max(0, Math.round(fb.offsetHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 38)); }
    document.documentElement.style.setProperty('--fmt-x', x + 'px'); // a wrapped (two-row) bar lifts the buttons above it by the extra height
    document.documentElement.style.setProperty('--kb', off + 'px'); document.documentElement.style.setProperty('--fmt-h', fb.classList.contains('hidden') ? '0px' : fb.offsetHeight + 'px'); // (3.59) the Collect bar sits above them
    mvFmt();
  }
  // On a phone, the formatting bar belongs to the keyboard: when the keyboard is put away (the back button or the
  // keyboard's own button), the bar goes too instead of staying as a strip at the bottom of the screen.
  var kbOpen = false, coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  function watchKeyboard() {
    var vv = window.visualViewport; if (!vv || !coarse) return;
    // The page may shrink with the keyboard, so compare with the tallest the screen has been at this width.
    if (vv.width !== S.kbW) { S.kbW = vv.width; S.kbH = 0; }
    S.kbH = Math.max(S.kbH || 0, vv.height);
    var off = S.kbH - vv.height;
    if (off > 120) kbOpen = true;
    else if (kbOpen) {
      kbOpen = false;
      if (!$('fmtBar').classList.contains('hidden')) { showFmt(false); if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.ProseMirror')) document.activeElement.blur(); }
    }
  }
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', function () { placeFmt(); watchKeyboard(); });
    visualViewport.addEventListener('scroll', placeFmt);
  }
  var FMT_STATE = {
    bold: function (ed) { return ed.isActive('bold'); }, italic: function (ed) { return ed.isActive('italic'); },
    underline: function (ed) { return ed.isActive('underline'); }, strike: function (ed) { return ed.isActive('strike'); },
    highlight: function (ed) { return ed.isActive('highlight'); }, h1: function (ed) { return ed.isActive('heading', { level: 1 }); },
    h2: function (ed) { return ed.isActive('heading', { level: 2 }); }, hmore: function (ed) { return [3, 4, 5, 6].some(function (l) { return ed.isActive('heading', { level: l }); }); }, bullet: function (ed) { return ed.isActive('bulletList'); },
    ordered: function (ed) { return ed.isActive('orderedList'); }, task: function (ed) { return ed.isActive('taskList'); },
    quote: function (ed) { return ed.isActive('blockquote'); }, center: function (ed) { return ed.isActive({ textAlign: 'center' }); },
    right: function (ed) { return ed.isActive({ textAlign: 'right' }); }, link: function (ed) { return ed.isActive('link'); },
    sup: function (ed) { return ed.isActive('superscript'); }, sub: function (ed) { return ed.isActive('subscript'); }, table: function (ed) { return ed.isActive('table'); } // (3.73)
  };
  function updateFmt(ed) {
    if (!ed) return;
    shFmt(ed); // (3.79)
    Array.prototype.forEach.call($('fmtBar').querySelectorAll('[data-f]'), function (b) {
      var f = FMT_STATE[b.dataset.f];
      if (f) b.setAttribute('aria-pressed', f(ed) ? 'true' : 'false');
    });
  }
  $('fmtBar').addEventListener('pointerdown', function (e) { if (e.target.closest('button')) e.preventDefault(); }); // keep the caret where it is
  var popHome = null; // where #pop stands in the note
  function popAt(btn, html, onClick) {
    var r = btn.getBoundingClientRect(), pop = $('pop');
    pop.innerHTML = html; pop.dataset.from = btn.closest('#tools') ? 'tools' : '';
    // (3.92.2) a menu from inside a Colours card that stands on the page has to stand there too, or it lies under the card
    var over = btn.closest('.tl-colpop'), top = over && over.parentNode === document.body;
    if (top !== (pop.parentNode === document.body)) { if (top) { popHome = pop.nextSibling; document.body.appendChild(pop); } else $('editorView').insertBefore(pop, popHome); }
    pop.classList.remove('hidden');
    if (btn.closest('#tools')) { // from the tool rail: beside it, on the side with room, never over it (3.24.1)
      var onLeft = r.left < window.innerWidth / 2;
      pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, onLeft ? r.right + 10 : r.left - pop.offsetWidth - 10)) + 'px';
      pop.style.top = Math.max(8, Math.min(window.innerHeight - pop.offsetHeight - 8, r.top + r.height / 2 - pop.offsetHeight / 2)) + 'px';
    } else {
      pop.style.left = Math.max(8, Math.min(window.innerWidth - pop.offsetWidth - 8, r.left)) + 'px';
      pop.style.top = Math.max(8, r.top - pop.offsetHeight - 8) + 'px';
    }
    pop.onclick = function (e) { var b = e.target.closest('button'); if (b) onClick(b); };
  }
  $('pop').addEventListener('pointerdown', function (e) { if (e.target.closest('button')) e.preventDefault(); });
  $('fmtBar').addEventListener('click', function (e) {
    var b = e.target.closest('[data-f]');
    if (b && b.dataset.f === 'image') { pickImage(); return; }
    if (b && b.dataset.f === 'collect') { collectAdd(); return; } // (3.59)
    var ed = S.canvas && S.canvas.active();
    if (!b || !ed) return;
    fmtDo(b.dataset.f, b, ed, false);
  });
  // ---------- (3.76, item 8) The app's own text menu ----------
  // Pick words in a text (hold, or double tap) and a bar shows by them: Cut, Copy, Paste, Select all, and under ⋮ Share,
  // Search the web, Translate, Collect, Link. Trial: Settings › Look › Android's own text menu, Try to hide (it stops the
  // long-press menu event in texts; whether Android's own bar still shows is what the trial finds out on the phone).
  function osMenuHide() { return (PREF.osMenu || 'hide') === 'hide'; }
  document.addEventListener('contextmenu', function (e) {
    var t = e.target; if (!t || !t.closest || !t.closest('.ProseMirror') || e.pointerType === 'mouse') return; // a mouse keeps the browser's own menu
    if (osMenuHide()) e.preventDefault();
    setTimeout(function () { txtMenu(true); }, 0); // a hold on an empty spot or the caret: Paste and Select all
  }, true);
  var TXM = { t: 0, force: false };
  function txSel() { // the picked words, if they are in a text of this note
    var sel = getSelection(); if (!sel || !sel.rangeCount) return null;
    var n = sel.anchorNode, el = n && (n.nodeType === 1 ? n : n.parentElement), pm = el && el.closest && el.closest('.ProseMirror');
    if (!pm || S.view !== 'note') return null;
    return { sel: sel, pm: pm, text: sel.toString(), edit: pm.getAttribute('contenteditable') === 'true', r: sel.getRangeAt(0).getBoundingClientRect() };
  }
  function txtMenu(force) {
    var m = $('txtMenu'), x = txSel();
    if (force) { TXM.force = true; var s0 = getSelection(); TXM.at = { n: s0 && s0.anchorNode, o: s0 && s0.anchorOffset, t: Date.now() }; }
    if (!x || (!x.text.trim() && !TXM.force)) { if (m) m.classList.add('hidden'); TXM.force = false; return; }
    if (!m) {
      m = document.createElement('div'); m.id = 'txtMenu'; m.className = 'txt-menu hidden'; m.setAttribute('role', 'toolbar'); m.setAttribute('aria-label', 'Text menu');
      document.body.appendChild(m);
      m.addEventListener('pointerdown', function (e) { e.preventDefault(); }); // the words stay picked
      m.addEventListener('click', txtMenuDo);
    }
    var has = !!x.text.trim(), B = function (k, l, on) { return on === false ? '' : '<button type="button" data-tx="' + k + '">' + l + '</button>'; };
    m.innerHTML = '<div class="txm-row">' + B('cut', 'Cut', x.edit && has) + B('copy', 'Copy', has) + B('paste', 'Paste', x.edit) + B('all', has && x.edit && S.canvas && S.canvas.canSpace() ? 'All' : 'Select all') + (has && x.edit && S.canvas && S.canvas.canSpace() ? '<button type="button" data-tx="space" class="sp" title="To the space: only these words">Space</button>' : '') + // (3.103, #361)
      (has ? '<button type="button" data-tx="more" aria-label="More" title="More">⋮</button>' : '') + '</div>' +
      '<div class="txm-more hidden">' + B('share', 'Share', !!navigator.share) + B('search', 'Search the web') + B('translate', 'Translate') + B('collect', 'Collect') + B('link', 'Link', x.edit) + '</div>';
    m.classList.remove('hidden'); txPlace(m, x);
  }
  function txPlace(m, x) {
    var r = x.r.width || x.r.height ? x.r : x.pm.getBoundingClientRect(), w = m.offsetWidth, h = m.offsetHeight, vv = window.visualViewport, H = vv ? vv.height + vv.offsetTop : innerHeight;
    var left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)), top = r.top - h - 12;
    [$('fmtBar'), $('penOpts').querySelector('.shrow')].forEach(function (e) { var b = e && mvShown(e); if (b) H = Math.min(H, b.top); }); // (3.79) never over the buttons above the keys
    if (top < 60) top = Math.min(H - h - 6, r.bottom + 30); // below, past the handles
    m.style.left = left + 'px'; m.style.top = top + 'px';
  }
  // (3.93.1) Paste and Select all belong to the spot that was held: they go once the caret moves on, something is typed or scrolled, or a
  // tap lands elsewhere. Just after the hold the phone still settles the caret and opens the keyboard: that doesn't count.
  function txSpotOff() { if (!TXM.force) return; TXM.force = false; var x = txSel(), m = $('txtMenu'); if (m && !(x && x.text.trim())) m.classList.add('hidden'); }
  function txSettles() { return Date.now() - TXM.at.t < 700; }
  document.addEventListener('input', function (e) { if (e.target.closest && e.target.closest('.ProseMirror')) txSpotOff(); }, true);
  document.addEventListener('pointerdown', function (e) { if (!(e.target.closest && e.target.closest('#txtMenu'))) txSpotOff(); }, true);
  document.addEventListener('selectionchange', function () {
    if (TXM.force) { var s0 = getSelection(), a = TXM.at; if (s0 && !s0.isCollapsed) TXM.force = false; else if (s0 && (s0.anchorNode !== a.n || s0.anchorOffset !== a.o)) { if (txSettles()) { a.n = s0.anchorNode; a.o = s0.anchorOffset; } else txSpotOff(); } }
    clearTimeout(TXM.t); TXM.t = setTimeout(function () { txtMenu(false); }, 180); });
  addEventListener('scroll', function () { if (TXM.force && !txSettles()) txSpotOff(); var m = $('txtMenu'); if (m && !m.classList.contains('hidden')) txtMenu(false); }, true);
  function txtMenuDo(e) {
    var b = e.target.closest('[data-tx]'), m = $('txtMenu'); if (!b) return;
    var k = b.dataset.tx, x = txSel(), text = x ? x.text : '', done = function () { m.classList.add('hidden'); TXM.force = false; };
    if (k === 'more') { m.querySelector('.txm-more').classList.toggle('hidden'); if (x) txPlace(m, x); return; }
    if (k === 'copy' || k === 'cut') { var ok = false; try { ok = document.execCommand(k); } catch (er) {} if (!ok && navigator.clipboard) navigator.clipboard.writeText(text).catch(function () {}); if (k === 'cut' && !ok && x) document.execCommand('delete'); toast(k === 'cut' ? 'Cut.' : 'Copied.'); return done(); }
    if (k === 'paste') {
      if (!navigator.clipboard || !navigator.clipboard.readText) { toast('This browser can\u2019t paste from a button: hold in the text and use the keyboard\u2019s Paste.', null, null, 5000); return done(); }
      navigator.clipboard.readText().then(function (t) { if (t) document.execCommand('insertText', false, t); }).catch(function () { toast('Paste needs leave to read the clipboard: allow it when the browser asks.', null, null, 5000); });
      return done();
    }
    if (k === 'all') { var pm = x && x.pm; if (pm) { var rg = document.createRange(); rg.selectNodeContents(pm); var sl = getSelection(); sl.removeAllRanges(); sl.addRange(rg); } return; }
    if (k === 'share') { navigator.share({ text: text }).catch(function () {}); return done(); }
    if (k === 'search') { window.open('https://www.google.com/search?q=' + encodeURIComponent(text), '_blank', 'noopener'); return done(); }
    if (k === 'translate') { window.open('https://translate.google.com/?sl=auto&op=translate&text=' + encodeURIComponent(text), '_blank', 'noopener'); return done(); }
    if (k === 'collect') { collectAdd(); return done(); }
    if (k === 'space') { var sr = m.getBoundingClientRect(); done(); if (S.canvas) S.canvas.spaceWords(sr); return; } // (3.103, #361)
    if (k === 'link') { var ed = S.canvas && S.canvas.active(); if (ed) fmtDo('link', b, ed, false); else toast('Tap into the text first, then pick the words for the link.'); m.classList.add('hidden'); return; }
  }
  // (3.28, #80) The formatting, shared by the bar above the keyboard and the Text tool's card. quiet = not typing:
  // no caret and no keyboard; letter changes (bold, font, size, colour…) then go on the whole box.
  var CHAR_F = { bold: 1, italic: 1, underline: 1, strike: 1, highlight: 1, color: 1, font: 1, size: 1, left: 1, center: 1, right: 1, justify: 1, clear: 1 };
  // ---------- Tables (3.95, #315): their buttons, sums and looks; --- lines (#317) ----------
  // The work itself is QNTab's (canvas.js). Here: TB, the table with the caret { ed, i: which table, r, c: the cell, kind: what is picked
  // ('cell', 'row', 'col'), card, tab: its card is out, eq: a sum is being written in the cell }, the handles on it (PREF.tabWay 'on',
  // or only the card), and TH, the --- line that was tapped.
  var QT = window.QNTab, TB = null, TH = null, tbRaf = 0, TBC = ['#3d6b4f', '#f3c9a8', '#f7d774', '#a9cdea', '#d9b8e6'], REFC = ['#2f6fd0', '#2f8f57', '#b0621a', '#8a4fbf', '#c2375f'];
  var TBI = { sum: '<path d="M17 5H7l6 7-6 7h10"/>', fill: '<path d="M5 12l7-7 7 7-7 7z"/><path d="M5 12h14"/>', al: '<path d="M4 6h16M10 12h10M6 18h14"/>', more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    cl: '<rect x="11" y="4" width="9" height="16" rx="1.5"/><path d="M5 9v6M2 12h6"/>', cr: '<rect x="4" y="4" width="9" height="16" rx="1.5"/><path d="M19 9v6M16 12h6"/>', ru: '<rect x="4" y="11" width="16" height="9" rx="1.5"/><path d="M9 5h6M12 2v6"/>', rd: '<rect x="4" y="4" width="16" height="9" rx="1.5"/><path d="M9 19h6M12 16v6"/>', sort: '<path d="M7 5v14M4 16l3 3 3-3M13 7h8M13 12h6M13 17h4"/>', del: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>' };
  function tbIc(k) { return '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + TBI[k] + '</svg>'; }
  function tbEl(id, cls, to) { var e = $(id); if (!e) { e = document.createElement('div'); e.id = id; e.className = cls; to.appendChild(e); } return e; }
  function tbGet() { return TB && !TB.ed.isDestroyed ? QT.get(TB.ed, TB.i) : null; }
  function tbDom(t) { var d = TB.ed.view.nodeDOM(t.p); return d && d.rows ? d : d && d.querySelector ? d.querySelector('table') : null; }
  function tabSel() { if (!tbRaf) tbRaf = requestAnimationFrame(function () { tbRaf = 0; tabSync(); }); }
  function tabSync() {
    var ed = S.canvas && S.canvas.active(), was = TB, foc = !!ed && !ed.isDestroyed && ed.view.hasFocus();
    if (TB && (!S.canvas || TB.ed.isDestroyed)) TB = null;
    if (!foc) { if (TB && TB.card) tabDraw(); else tabOff(); return; }
    var q = ed.isActive('table') ? QT.at(ed) : null; if (!q) return tabOff();
    if (!TB || TB.ed !== ed || TB.i !== q.i) TB = { ed: ed, i: q.i, r: q.r, c: q.c, kind: 'cell', card: !!(was && was.card), tab: was && was.tab || 'rows', raf: TB && TB.raf };
    else if (TB.r !== q.r || TB.c !== q.c) { TB.r = q.r; TB.c = q.c; TB.kind = 'cell'; TB.src = null; TB.was = null; }
    var t = tbGet(), x = t && t.g[TB.r][TB.c]; TB.eq = !!(x && !t.joined && /^\s*=(?![>=])/.test(x.t)); tabDraw();
  }
  function tabOff() { if (TB) cancelAnimationFrame(TB.raf); TB = null; ['tabUi', 'tabCard'].forEach(function (k) { var e = $(k); if (e) e.remove(); }); if (document.body.classList.contains('tab-low')) { document.body.classList.remove('tab-low'); placeFmt(); } }
  function tabDraw() { if (!TB) return; TB.key = ''; if (!TB.raf) tabLoop(); else tabPlace(); }
  function tabLoop() { TB.raf = requestAnimationFrame(function f() { if (!TB) return; TB.raf = requestAnimationFrame(f); tabPlace(); }); }
  function tabPlace() { // the page may move, zoom or scroll under it: looked at once a frame, drawn again only when something moved
    if (TB.drag) return; var t = tbGet(), el = t && tbDom(t); if (!el || !el.isConnected) { return TB.ed.isDestroyed || !t ? tabOff() : undefined; }
    var R = el.getBoundingClientRect(), key = [R.left, R.top, R.width, R.height, innerWidth, innerHeight, shKb(), $('fmtBar').offsetHeight].join(); if (key === TB.key) return; TB.key = key; TB.el = el;
    var ui = tbEl('tabUi', 'tabui', $('editorView')), h = '', row = function (r) { return el.rows[r].getBoundingClientRect(); }, cr = function (r, c) { return el.rows[r].cells[c].getBoundingClientRect(); };
    var box = function (cls, l, tp, w, hh, a, inn) { return '<' + (a ? 'button type="button"' : 'i') + ' class="' + cls + '" style="left:' + l.toFixed(1) + 'px;top:' + tp.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;height:' + hh.toFixed(1) + 'px"' + (a || '') + '>' + (inn || '') + '</' + (a ? 'button' : 'i') + '>'; };
    TB.r = Math.min(TB.r, t.R - 1); TB.c = Math.min(TB.c, t.g[TB.r].length - 1); var turned = S.canvas.tabTurned(), W = innerWidth, flat = !turned && !t.joined && R.width > 90, z = Math.min(1, cr(0, 0).height / 26);
    if (flat && TB.eq) { // letters and numbers round it while a sum is written
      for (var c = 0; c < t.C; c++) { var a = cr(0, c); h += '<b class="ltr" style="left:' + a.left + 'px;top:' + (R.top - 18) + 'px;width:' + a.width + 'px">' + QT.col(c) + '</b>'; }
      for (var r = 0; r < t.R; r++) { var b = row(r); h += '<b class="ltr" style="left:' + (R.left - 19) + 'px;top:' + (b.top + b.height / 2 - 8) + 'px;width:16px">' + (r + 1) + '</b>'; }
      tbRefs(t).forEach(function (q) { if (!t.g[q.r1] || !t.g[q.r2] || q.c2 >= t.C) return; var a = cr(q.r1, q.c1), b = cr(q.r2, q.c2); h += '<i class="pick ref" style="--rc:' + q.col + ';left:' + (a.left - 1) + 'px;top:' + (a.top - 1) + 'px;width:' + (b.right - a.left + 2) + 'px;height:' + (b.bottom - a.top + 2) + 'px"></i>'; });
      var own = cr(TB.r, TB.c); h += box('pick own', own.left - 1, own.top - 1, own.width + 2, own.height + 2);
    } else if (flat) {
      if (TB.kind === 'col') { var p = cr(0, TB.c); h += box('pick', p.left - 1, R.top - 1, p.width + 2, R.height + 2); }
      else if (TB.kind === 'row') { var p2 = row(TB.r); h += box('pick', R.left - 1, p2.top - 1, R.width + 2, p2.height + 2); }
      else if (TB.card) { var p3 = cr(TB.r, TB.c); h += box('pick', p3.left - 1, p3.top - 1, p3.width + 2, p3.height + 2); }
      if ((PREF.tabWay || 'on') === 'on' && z > 0.55 && TB.ed.view.hasFocus()) {
        for (c = 0; c < t.C; c++) { a = cr(0, c); h += box('han col' + (TB.kind === 'col' && TB.c === c ? ' on' : ''), a.left + 2, R.top - 27, a.width - 4, 26, ' data-hc="' + c + '" aria-label="Column ' + QT.col(c) + ': tap to pick it, pull to move it"', '<b></b>'); }
        for (r = 0; r < t.R; r++) { b = row(r); h += box('han row' + (TB.kind === 'row' && TB.r === r ? ' on' : ''), R.left - 27, b.top + 2, 26, b.height - 4, ' data-hr2="' + r + '" aria-label="Row ' + (r + 1) + ': tap to pick it, pull to move it"', '<b></b>'); }
        for (c = 0; c < t.C - 1; c++) { a = cr(0, c); h += box('han wid' + (TB.kind === 'col' && (TB.c === c || TB.c === c + 1) ? ' on' : ''), a.right - 11, R.top - 29, 22, 28, ' data-hw="' + c + '" aria-label="Pull to change the width of column ' + QT.col(c) + '"', '<b></b>'); }
      }
    }
    if (TB.html !== h) { ui.innerHTML = TB.html = h; TB.bar = null; }
    var B = ui.querySelector('.tbar'); if (flat && !TB.eq && !TB.card && TB.kind !== 'cell') {
      if (!B) { B = document.createElement('div'); B.className = 'tbar'; var cl = TB.kind === 'col', q = function (k, i, n) { return '<button type="button" data-tb="' + k + '" aria-label="' + n + '" title="' + n + '">' + tbIc(i) + '</button>'; };
        B.innerHTML = (cl ? q('cl', 'cl', 'New column at the left') + q('cr', 'cr', 'New column at the right') : q('ru', 'ru', 'New row above') + q('rd', 'rd', 'New row below')) + '<i></i>' + q('sums', 'sum', 'Sums') + q('fill', 'fill', 'Colour') + (cl ? q('al', 'al', 'Left, middle or right') + q('sort', 'sort', 'Sort by this column; again: the other way round') : '') + q(cl ? 'dc' : 'dr', 'del', cl ? 'Delete this column' : 'Delete this row') + '<i></i>' + q('more', 'more', 'More'); ui.appendChild(B); }
      var k = TB.kind === 'col' ? cr(0, TB.c) : row(TB.r), top = $('topChrome').getBoundingClientRect(), lo = 60, hi = innerHeight - shKb() - ($('fmtBar').offsetHeight || 0) - 8, y = TB.kind === 'col' ? R.bottom + 10 : k.bottom + 10, bh = B.offsetHeight;
      if (y + bh > hi) y = (TB.kind === 'col' ? R.top - 32 : k.top - 10) - bh; y = Math.max(lo, Math.min(hi - bh, y)); B.style.left = Math.max(8, Math.min(W - B.offsetWidth - 8, k.left + k.width / 2 - B.offsetWidth / 2)) + 'px'; B.style.top = y + 'px';
    } else if (B) B.remove();
    tabCard(t, R);
  }
  function tbRefs(t) { // the cells a sum being written uses, each with its colour
    var L = [], tk = QT.lex(t.g[TB.r][TB.c].t.replace(/^\s*=/, '')) || [], seen = {}, n = 0;
    for (var i = 0; i < tk.length; i++) { var a = tk[i], b = tk[i + 1] && tk[i + 1].s === ':' && tk[i + 2] && tk[i + 2].t === 'ref' ? tk[i + 2] : null; if (a.t !== 'ref') continue; if (b) i += 2; b = b || a; var o = { r1: Math.min(a.r, b.r), r2: Math.max(a.r, b.r), c1: Math.min(a.c, b.c), c2: Math.max(a.c, b.c) }, k = [o.r1, o.c1, o.r2, o.c2].join(); if (seen[k] == null) seen[k] = n++; o.col = REFC[seen[k] % REFC.length]; o.n = QT.col(a.c) + (a.r + 1) + (b === a ? '' : ':' + QT.col(b.c) + (b.r + 1)); L.push(o); }
    return L;
  }
  function tabCard(t, R) {
    var on = TB.card || TB.eq, c = $('tabCard'); if (!on) { if (c) { c.remove(); document.body.classList.remove('tab-low'); placeFmt(); } return; }
    c = tbEl('tabCard', 'tabcard', document.body); var h = TB.eq ? tabWriteHtml(t) : tabCardHtml(t); if (c._h !== h) { var st = c.scrollTop; c.innerHTML = c._h = h; c.scrollTop = st; }
    var W = innerWidth, kb = shKb(), w = Math.min(W - 16, TB.eq ? 480 : 460), low = W < 700; c.classList.toggle('low', low); c.style.width = low && W < 700 ? W - 16 + 'px' : w + 'px'; c.style.maxHeight = Math.max(180, innerHeight - kb - 70) + 'px';
    if (document.body.classList.contains('tab-low') !== low) { document.body.classList.toggle('tab-low', low); placeFmt(); }
    var x, y, H = c.offsetHeight, floor = innerHeight - kb - 8;
    if (low) { x = (W - c.offsetWidth) / 2; y = floor - H; }
    else { floor -= $('fmtBar').offsetHeight || 0; if (TB.eq && R.bottom + 12 + H < floor) { x = R.left; y = R.bottom + 12; } else if (R.right + 20 + w < W - 8) { x = R.right + 20; y = R.top - 20; } else if (R.left - 20 - w > 80) { x = R.left - 44 - w; y = R.top - 20; } else { x = W - w - 12; y = floor - H; } y = Math.max(60, Math.min(floor - H, y)); x = Math.max(8, Math.min(W - w - 8, x)); }
    c.style.left = Math.round(x) + 'px'; c.style.top = Math.round(y) + 'px'; if (low && c._t !== Math.round(y)) { c._t = Math.round(y); if (TB.ed.view.hasFocus()) S.canvas.tabCaret(); }
  }
  function tbB(a, label, on, cls) { return '<button type="button" data-tb="' + a + '"' + (on == null ? '' : ' aria-pressed="' + !!on + '"') + (cls ? ' class="' + cls + '"' : '') + '>' + label + '</button>'; }
  function tbDots(a, cur, none) { var cs = TBC.concat(cur && cur !== '-' && TBC.indexOf(cur) < 0 ? [cur] : []); return '<div class="dots">' + tbB(a + '|', '<b class="none"></b>', none, 'dot" aria-label="No colour" title="No colour') + cs.map(function (x) { return tbB(a + '|' + x, '<b style="background:' + (x === 'ink' ? 'var(--ink)' : x) + '"></b>', x === cur, 'dot" aria-label="Colour ' + x); }).join('') + tbB(a + 'any', '<b class="any"></b>', null, 'dot" aria-label="Any colour" title="Any colour') + '</div>'; }
  function tbTarget(t) { // where a sum from the list goes: the cell in hand; for a picked column its foot (a new row when that is taken), for a row its end
    var r = TB.r, c = TB.c, add = false, free = function (x) { return x.f || !x.t.trim(); };
    if (TB.kind === 'col') { r = t.R - 1; if (!free(t.g[r][c]) || t.g[r][0].h) { r = t.R; add = true; } } else if (TB.kind === 'row' && free(t.g[r][t.C - 1])) c = t.C - 1;
    return { r: r, c: c, add: add, g: add ? t.g.concat([t.g[0].map(function () { return { t: '', h: false }; })]) : t.g };
  }
  var PRE = [['Grid', {}], ['Lines', { n: 'across', hc: '-' }], ['Stripes', { n: 'none', st: 1, hc: '#3d6b4f' }], ['Plain', { n: 'none', hc: '-' }], ['Colour head', { n: 'across', hc: '#f3c9a8' }]];
  function tbThumb(l) {
    var s = ''; for (var r = 0; r < 4; r++) { var y = r * 13, hd = !r && l.hc !== '-'; s += '<path d="M0 ' + y + 'h72v13H0z" fill="' + (hd ? l.hc || '#e7e1d4' : l.st && r % 2 === 0 ? '#e6ede7' : '#fff') + '"/><path d="M6 ' + (y + 6.5) + 'h' + (r ? 17 : 21) + 'M48 ' + (y + 6.5) + 'h16" stroke="' + (hd && l.st ? '#fff' : '#8a8378') + '" stroke-width="3" stroke-linecap="round"/>' + (r && l.n !== 'none' ? '<path d="M0 ' + y + 'h72" stroke="#c4bcab"/>' : ''); }
    return '<svg viewBox="0 0 72 52" width="60" height="43">' + s + (l.n ? '' : '<path d="M36 0v52" stroke="#c4bcab"/>') + '</svg>';
  }
  function tabCardHtml(t) {
    var tab = t.joined && TB.tab === 'sums' ? 'rows' : TB.tab, l = t.look || {}, P = TB.kind, h = '<div class="tabs" role="tablist">' + [['rows', 'Rows, columns'], ['sums', 'Sums'], ['look', 'Look']].map(function (x) { return '<button type="button" role="tab" data-tb="tab|' + x[0] + '" aria-selected="' + (x[0] === tab) + '">' + x[1] + '</button>'; }).join('') + tbB('x', '×', null, 'x" aria-label="Close') + '</div>';
    if (tab === 'rows') {
      h += '<div class="chips">' + tbB('ru', tbIc('ru') + 'Row above') + tbB('rd', tbIc('rd') + 'Row below') + tbB('cl', tbIc('cl') + 'Column left') + tbB('cr', tbIc('cr') + 'Column right') + '</div>' +
        (t.joined ? '<p>Some cells here are joined, so moving, sorting and sums aren’t possible in this table.</p>' : '<div class="chips"><span>Move row</span>' + tbB('mu', '∧', null, 'sq" aria-label="Move the row up') + tbB('md', '∨', null, 'sq" aria-label="Move the row down') + '<span>Move column</span>' + tbB('ml', '‹', null, 'sq" aria-label="Move the column to the left') + tbB('mr', '›', null, 'sq" aria-label="Move the column to the right') + '</div>' +
        '<h4>This column</h4><div class="chips">' + tbB('sa', 'Sort A–Z, 1–9') + tbB('sd', 'Z–A, 9–1') + ['left', 'center', 'right'].map(function (a, i) { return tbB('al|' + a, ['Left', 'Middle', 'Right'][i], (t.g[0][Math.min(TB.c, t.C - 1)].n.attrs.align || 'left') === a); }).join('') + '<span>Width</span>' + tbB('w-', '−', null, 'sq" aria-label="Narrower') + tbB('w+', '+', null, 'sq" aria-label="Wider') + (l.w ? tbB('w0', 'All the same') : '') + '</div>') +
        '<div class="chips">' + tbB('dr', 'Delete row', null, 'danger') + tbB('dc', 'Delete column', null, 'danger') + tbB('dt', 'Delete table', null, 'danger') + '</div><div class="chips">' + tbB('way', 'Handles on the table', (PREF.tabWay || 'on') === 'on') + '</div>';
    } else if (tab === 'sums') {
      var q = tbTarget(t), n = function (k) { return +QT.peek(q.g, q.r, q.c, 'COUNT(' + k + ')').s || 0; }, src = TB.src || (n('ABOVE') ? 'ABOVE' : n('LEFT') ? 'LEFT' : 'ABOVE'), N = n(src), f = !q.add && t.g[q.r][q.c].f;
      if (f) { var fr = QT.calc(t.g).filter(function (z) { return z.r === q.r && z.c === q.c; })[0]; h += '<div class="now"><b>= ' + esc(QT.nice(f)) + '</b>' + (fr && fr.er ? '<small>' + esc(fr.er) + '</small>' : '') + '</div><div class="chips">' + tbB('edit', 'Change it') + (q.r < QT.feet(t) - 1 ? tbB('fd', 'Fill down') : '') + tbB('keep', 'Keep only the number') + '</div>'; }
      h += '<h4>' + (N ? { ABOVE: N === 1 ? 'The number above' : 'The ' + N + ' numbers above', LEFT: 'The ' + N + ' numbers in this row', COLUMN: 'The ' + N + ' numbers in the column' }[src] : 'No numbers ' + { ABOVE: 'above', LEFT: 'at the left', COLUMN: 'in the column' }[src]) + (q.add ? ', in a new row' : ', in ' + QT.col(q.c) + (q.r + 1)) + '</h4><div class="res">' +
        [['SUM', 'Sum'], ['AVERAGE', 'Average'], ['MIN', 'Smallest'], ['MAX', 'Largest'], ['PRODUCT', 'Multiply'], ['COUNT', 'How many']].map(function (x) { var g = x[0] + '(' + src + ')', v = QT.peek(q.g, q.r, q.c, g); return tbB('put|' + g, '<span>' + x[1] + '</span><b>' + esc(v.s || '–') + '</b>', f === g); }).join('') + '</div>' +
        '<h4>Or</h4><div class="chips">' + [['ABOVE', 'Above'], ['LEFT', 'This row'], ['COLUMN', 'Whole column']].map(function (x) { return tbB('src|' + x[0], x[1], src === x[0]); }).join('') + tbB('pof', '% of…') + tbB('write', '= Write it yourself') + '</div>';
    } else {
      var F = TB.fill || (P === 'col' ? 'col' : P === 'row' ? 'row' : 'head'), bg = F === 'head' ? l.hc : (tbList(t, F).map(function (z) { return t.g[z[0]][z[1]].n.attrs.bg; }).filter(function (z, i, a) { return a[0] === z; }).length === tbList(t, F).length ? t.g[tbList(t, F)[0][0]][tbList(t, F)[0][1]].n.attrs.bg : null), same = function (p) { return (p.n || '') === (l.n || '') && !!p.st === !!l.st && (p.hc || '') === (l.hc || ''); };
      h += '<div class="pre">' + PRE.map(function (x, i) { return tbB('pre|' + i, tbThumb(x[1]) + '<span>' + x[0] + '</span>', same(x[1])); }).join('') + '</div>' +
        '<h4>Colour of</h4><div class="chips">' + [['head', 'Heading row'], ['cell', 'This cell'], ['row', 'This row'], ['col', 'This column']].map(function (x) { return tbB('of|' + x[0], x[1], F === x[0]); }).join('') + '</div>' + tbDots('bg', bg, !bg || bg === '-') +
        '<h4>Show</h4><div class="chips">' + tbB('nh', 'Heading row', !l.nh) + tbB('fc', 'Heading column', l.fc) + tbB('tr', 'Total row', l.tr) + tbB('st', 'Stripes', l.st) + tbB('lines', 'Lines…', TB.lines) + '</div>' +
        (TB.lines ? '<h4>Lines</h4><div class="chips">' + [['', 'All'], ['across', 'Across'], ['outer', 'Outline'], ['none', 'None']].map(function (x) { return tbB('ln|' + x[0], x[1], (l.n || '') === x[0]); }).join('') + '<span></span>' + tbB('lw-', '−', null, 'sq" aria-label="Thinner lines') + '<b>' + (l.lw || 1) + '</b>' + tbB('lw+', '+', null, 'sq" aria-label="Thicker lines') + '</div>' + tbDots('lc', l.lc, !l.lc) : '');
    }
    return h;
  }
  function tbList(t, F) { var L = [], r, c; if (F === 'cell') return [[TB.r, TB.c]]; if (F === 'row') { for (c = 0; c < t.g[TB.r].length; c++) L.push([TB.r, c]); return L; } for (r = 0; r < t.R; r++) if (t.g[r][TB.c] && !(F === 'col' && t.g[r][TB.c].h && t.R > 1)) L.push([r, TB.c]); return L; }
  function tabWriteHtml(t) {
    var s = t.g[TB.r][TB.c].t.replace(/^\s*=\s*/, ''), f = QT.norm(s), v = f && QT.peek(t.g, TB.r, TB.c, f), refs = tbRefs(t), i = 0, tk = QT.lex(s), txt = !tk ? esc(s) : '';
    if (tk) for (var n = 0; n < tk.length; n++) { var x = tk[n], q; if (x.t === 'ref') { q = refs[i++]; if (q && q.n.indexOf(':') > 0) n += 2; txt += '<i style="color:' + (q ? 'color-mix(in srgb, ' + q.col + ' 62%, var(--ink))' : '') + '">' + (q ? q.n : '') + '</i>'; } else txt += x.t === 'name' ? x.s[0] + x.s.slice(1).toLowerCase() : x.t === 'gone' ? '#' : esc({ '*': ' × ', '/': ' ÷ ', '+': ' + ', '-': ' − ', ',': ', ' }[x.s] || x.s); }
    return '<div class="wr"><b>= ' + txt + '</b><em>' + (v ? v.er ? esc(v.er) : '= ' + esc(v.s || 'empty') : '') + '</em></div><div class="keys">' + [['+', '+'], ['-', '−'], ['*', '×'], ['/', '÷'], ['%', '%'], ['(', '('], [')', ')'], ['SUM(', 'Sum'], ['AVERAGE(', 'Average']].map(function (x) { return tbB('ins|' + x[0], x[1]); }).join('') + tbB('no', '×', null, 'no" aria-label="Leave it as it was') + tbB('ok', '✓', null, 'ok" aria-label="Done') + '</div><small>Tap a cell to put it in, pull over several for a range.</small>';
  }
  function tbStep() { if (TB && S.canvas) S.canvas.tabStep(TB.ed); tabDraw(); }
  function tbWrite(s) { var t = tbGet(), q = tbTarget(t); if (q.add) { q.r = t.R - 1; q.c = TB.c; if (t.g[q.r][q.c].t.trim()) { QT.addRow(TB.ed, TB.i, t.R - 1, true); q.r++; } } var x = tbGet().g[q.r][q.c]; TB.was = { f: x.f, t: x.t, r: q.r, c: q.c }; var was = TB.was, ed = TB.ed; QT.write(ed, TB.i, q.r, q.c, s == null ? '=' + (x.f || '') : s); ed.commands.focus(); TB.r = q.r; TB.c = q.c; TB.kind = 'cell'; TB.was = was; TB.card = false; tabSync(); }
  function tbDone(no) { // the sum is written, or left as it was
    var ed = TB.ed, i = TB.i, r = TB.r, c = TB.c, w = TB.was;
    if (no) { if (w && w.f) QT.setF(ed, i, r, c, w.f); else QT.write(ed, i, r, c, w ? w.t : ''); TB.was = null; tbStep(); return tabSync(); }
    var s = tbGet().g[r][c].t; if (!QT.norm(s)) return toast('That can’t be read as a sum yet. It looks like =B2*C2 or =SUM(B2:B4).');
    QT.work(ed, { end: true }); QT.caret(ed, i, r, c); TB.was = null; tbStep(); tabSync(); var t = tbGet(), x = t && t.g[r][c]; if (!x || !x.f) return;
    var er = (QT.calc(t.g).filter(function (z) { return z.r === r && z.c === c; })[0] || {}).er; if (er) return toast(er + '.');
    if (r < QT.feet(t) - 1) toast('Worked out: ' + (x.t || 'empty until there are numbers') + '. The same for the rows below?', 'Fill down', function () { if (ed.isDestroyed) return; QT.fill(ed, i, r, c); if (S.canvas) S.canvas.tabStep(ed); }, 7000);
  }
  function tbIns(s) { TB.ed.view.dispatch(TB.ed.state.tr.insertText(s)); tabSync(); }
  function tbRef(a, b) { // a cell, or the cells from a to b, at the caret; in place of the one just put there
    var L = function (q) { return QT.col(q.c) + (q.r + 1); }, s = !b || a.r === b.r && a.c === b.c ? L(a) : L({ r: Math.min(a.r, b.r), c: Math.min(a.c, b.c) }) + ':' + L({ r: Math.max(a.r, b.r), c: Math.max(a.c, b.c) });
    var ed = TB.ed, $f = ed.state.selection.$from, was = $f.parent.textBetween(0, $f.parentOffset, ' ', ' '), m = /\$?[A-Z]{1,2}\$?\d{1,3}(?::\$?[A-Z]{1,2}\$?\d{1,3})?$/i.exec(was); ed.view.dispatch(ed.state.tr.insertText(s, $f.pos - (m ? m[0].length : 0), $f.pos)); tabSync();
  }
  function tbLook(k, v) { var t = tbGet(), l = Object.assign({}, t.look || {}); if (v) l[k] = v; else delete l[k]; QT.setLook(TB.ed, TB.i, l); tbStep(); }
  function tbBg(c, done) {
    var t = tbGet(), F = TB.fill || (TB.kind === 'col' ? 'col' : TB.kind === 'row' ? 'row' : 'head'); if (F === 'head') { var l = Object.assign({}, t.look || {}, { hc: c || '-' }); if (c) delete l.nh; QT.setLook(TB.ed, TB.i, l); } else QT.cells(TB.ed, TB.i, tbList(t, F), function (a) { a.bg = c || null; });
    if (done) tbStep(); else tabDraw();
  }
  function tbAct(k, v, b) {
    var ed = TB.ed, i = TB.i, r = TB.r, c = TB.c, kind = TB.kind, t = tbGet(), done = function (r2, c2) { TB.r = r2; TB.c = c2; TB.kind = kind; TB.key = ''; tbStep(); }; if (!t) return;
    if (t.joined && /^(ru|rd|cl|cr|dr|dc)$/.test(k)) { QT.caret(ed, i, r, c); try { ed.commands[{ ru: 'addRowBefore', rd: 'addRowAfter', cl: 'addColumnBefore', cr: 'addColumnAfter', dr: 'deleteRow', dc: 'deleteColumn' }[k]](); } catch (x) {} return tbStep(); }
    switch (k) {
      case 'x': TB.card = false; if (TB.ed.view.hasFocus()) return tabDraw(); return tabOff();
      case 'tab': TB.tab = v; if (v === 'look' && shKb() > 120 && document.activeElement) document.activeElement.blur(); return tabDraw(); // the keyboard makes room for the table
      case 'way': PREF.tabWay = (PREF.tabWay || 'on') === 'on' ? 'card' : 'on'; savePref(); return tabDraw();
      case 'ru': QT.addRow(ed, i, r, false); return done(r, 0); case 'rd': QT.addRow(ed, i, r, true); return done(r + 1, 0);
      case 'cl': QT.addCol(ed, i, c, false); return done(0, c); case 'cr': QT.addCol(ed, i, c, true); return done(0, c + 1);
      case 'dr': if (!QT.delRow(ed, i, r)) return tbAct('dt'); return done(Math.min(r, t.R - 2), 0);
      case 'dc': if (!QT.delCol(ed, i, c)) return tbAct('dt'); return done(0, Math.min(c, t.C - 2));
      case 'dt': QT.caret(ed, i, r, c); ed.commands.deleteTable(); if (S.canvas) S.canvas.tabStep(ed); return tabOff();
      case 'mu': case 'md': var r2 = r + (k === 'mu' ? -1 : 1); if (QT.move(ed, i, 'row', r, r2, c)) done(r2, c); return;
      case 'ml': case 'mr': var c2 = c + (k === 'ml' ? -1 : 1); if (QT.move(ed, i, 'col', c, c2, r)) done(r, c2); return;
      case 'sa': case 'sd': QT.sort(ed, i, c, k === 'sd'); return done(t.g[0][0].h ? 1 : 0, c);
      case 'sort': TB.desc = TB.sorted === c ? !TB.desc : false; TB.sorted = c; QT.sort(ed, i, c, TB.desc); done(t.g[0][0].h ? 1 : 0, c); return toast(TB.desc ? 'Sorted Z–A, 9–1.' : 'Sorted A–Z, 1–9. Tap again for the other way round.', null, null, 2500);
      case 'al': var A = ['left', 'center', 'right']; QT.align(ed, i, c, v || A[(A.indexOf(t.g[0][c].n.attrs.align || 'left') + 1) % 3]); return tbStep();
      case 'w-': case 'w+': case 'w0': var l = Object.assign({}, t.look || {}), w = l.w ? l.w.slice() : t.g[0].map(function () { return 100 / t.C; }); if (k === 'w0') delete l.w; else { w[c] = Math.max(6, w[c] * (k === 'w+' ? 1.2 : 1 / 1.2)); var sum = w.reduce(function (p, q) { return p + q; }, 0); l.w = w.map(function (x) { return x * 100 / sum; }); } QT.setLook(ed, i, l); return tbStep();
      case 'sums': TB.card = true; TB.tab = 'sums'; return tabDraw();
      case 'fill': TB.card = true; TB.tab = 'look'; TB.fill = kind === 'row' ? 'row' : 'col'; return tabDraw();
      case 'more': TB.card = true; TB.tab = 'rows'; return tabDraw();
      case 'src': TB.src = v; return tabDraw();
      case 'put': var q = tbTarget(t), old = !q.add && !t.g[q.r][q.c].f && t.g[q.r][q.c].t.trim(); if (q.add) { QT.addRow(ed, i, t.R - 1, true); if (q.c) QT.write(ed, i, q.r, 0, 'Total'); } QT.setF(ed, i, q.r, q.c, v); QT.caret(ed, i, q.r, q.c); kind = 'cell'; done(q.r, q.c); if (old) toast('“' + old + '” made room for the sum. Undo brings it back.'); return;
      case 'edit': return tbWrite(null); case 'write': return tbWrite('=');
      case 'pof': var g = tbTarget(t), x = g.c > 0 && !g.add ? t.g[g.r][g.c - 1] : null, nm = x && QT.num(x.t); return tbWrite('=' + (nm ? QT.col(g.c - 1) + (g.r + 1) + (nm.pct ? ' of ' : '% of ') : ''));
      case 'fd': var qf = tbTarget(t), n = QT.fill(ed, i, qf.r, qf.c); tbStep(); return toast('The same sum in ' + n + (n === 1 ? ' row' : ' rows') + ' below.', null, null, 2500);
      case 'keep': var qk = tbTarget(t); QT.unF(ed, i, qk.r, qk.c); return tbStep();
      case 'pre': var L = t.look || {}, o = Object.assign({}, PRE[+v][1]); ['w', 'tr', 'fc'].forEach(function (z) { if (L[z]) o[z] = L[z]; }); QT.setLook(ed, i, o); return tbStep();
      case 'of': TB.fill = v; return tabDraw();
      case 'bg': return tbBg(v, true); case 'bgany': return colourPop(b, { k: 'tab', get: function () { return '#a9cdea'; }, set: function (z, fin) { if (fin && TB) tbBg(z === 'ink' ? cpHex('ink') : z, true); } });
      case 'nh': case 'fc': case 'tr': case 'st': return tbLook(k, !(t.look || {})[k]);
      case 'lines': TB.lines = !TB.lines; return tabDraw(); case 'ln': return tbLook('n', v);
      case 'lw-': case 'lw+': return tbLook('lw', Math.max(1, Math.min(6, ((t.look || {}).lw || 1) + (k === 'lw+' ? 1 : -1))));
      case 'lc': return tbLook('lc', v); case 'lcany': return colourPop(b, { k: 'tab', get: function () { return (t.look || {}).lc || '#888888'; }, set: function (z, fin) { if (fin && TB) tbLook('lc', z); } });
      case 'ins': return tbIns(v); case 'ok': return tbDone(); case 'no': return tbDone(true);
    }
  }
  document.addEventListener('click', function (e) { var b = TB && e.target.closest && e.target.closest('#tabUi [data-tb], #tabCard [data-tb]'); if (!b) return; var k = b.dataset.tb.split('|'); tbAct(k[0], k.slice(1).join('|'), b); });
  $('toastBtn').addEventListener('pointerdown', function (e) { if (TB) e.preventDefault(); }); // Fill down from the message keeps the caret
  function tabOpen() { if (TB && TB.card) return tbAct('x'); tabSync(); if (TB) { TB.card = true; if (TB.kind === 'cell' && !TB.tab) TB.tab = 'rows'; tabDraw(); } }
  // The handles: a tap picks, a pull moves a row or column, or changes a width. Everything here keeps the caret, and so the keyboard.
  document.addEventListener('pointerdown', function (e) {
    if (!TB || !e.target.closest) return; var inn = e.target.closest('#tabUi, #tabCard');
    if (!inn) { if (TB.card && !(TB.el && TB.el.contains(e.target)) && !e.target.closest('.tl-colpop, #pop, #fmtBar, #toast, #topChrome, .shelf, #tools')) { TB.card = false; tabSel(); } return; }
    if (e.target.closest('button') || inn.id === 'tabUi') e.preventDefault(); var h = e.target.closest('.han'); if (!h) return; e.stopPropagation();
    var d = h.dataset, D = { k: d.hc != null ? 'col' : d.hr2 != null ? 'row' : 'wid', n: +(d.hc || d.hr2 || d.hw || 0), x: e.clientX, y: e.clientY, h: h }, t = tbGet(), el = TB.el; if (!t || !el) return; try { h.setPointerCapture(e.pointerId); } catch (x) {}
    var rs = [].map.call(D.k === 'row' ? el.rows : el.rows[0].cells, function (x) { var q = x.getBoundingClientRect(); return D.k === 'row' ? [q.top, q.bottom] : [q.left, q.right]; }), R = el.getBoundingClientRect(), mark = null, w0 = null;
    function mv(ev) {
      var dx = ev.clientX - D.x, dy = ev.clientY - D.y; if (!D.on && Math.hypot(dx, dy) < 7) return; if (!D.on) { D.on = TB.drag = true; mark = document.createElement('i'); mark.className = 'mark'; h.parentNode.appendChild(mark); h.classList.add('on'); }
      if (D.k === 'wid') { var a = rs[D.n][0], b = rs[D.n + 1][1], x = Math.max(a + 24, Math.min(b - 24, ev.clientX)); D.w = rs.map(function (q, i) { return i === D.n ? x - a : i === D.n + 1 ? b - x : q[1] - q[0]; }); h.style.left = x - 11 + 'px'; mark.style.cssText = 'left:' + (x - 1) + 'px;top:' + (R.top - 2) + 'px;width:2px;height:' + (R.height + 4) + 'px'; return; }
      var p = D.k === 'row' ? ev.clientY : ev.clientX, to = 0; rs.forEach(function (q, i) { if (p > (q[0] + q[1]) / 2) to = i + 1; }); D.to = to > D.n ? to - 1 : to; var at = to < rs.length ? rs[to][0] : rs[rs.length - 1][1];
      h.style.transform = D.k === 'row' ? 'translateY(' + dy + 'px)' : 'translateX(' + dx + 'px)'; mark.style.cssText = D.k === 'row' ? 'left:' + R.left + 'px;top:' + (at - 1.5) + 'px;width:' + R.width + 'px;height:3px' : 'left:' + (at - 1.5) + 'px;top:' + R.top + 'px;width:3px;height:' + R.height + 'px';
    }
    function up(ev) {
      h.removeEventListener('pointermove', mv); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); if (mark) mark.remove(); if (!TB) return; TB.drag = false; TB.html = '';
      if (ev.type === 'pointercancel') return tabDraw(); var ed = TB.ed, i = TB.i;
      if (!D.on) { if (D.k === 'wid') return tabDraw(); var same = TB.kind === D.k && (D.k === 'col' ? TB.c : TB.r) === D.n; if (D.k === 'col') QT.caret(ed, i, TB.r, D.n); else QT.caret(ed, i, D.n, TB.c); if (D.k === 'col') TB.c = D.n; else TB.r = D.n; TB.kind = same ? 'cell' : D.k; return tabDraw(); }
      if (D.k === 'wid') { if (D.w) { var s = D.w.reduce(function (p, q) { return p + q; }, 0), l = Object.assign({}, tbGet().look || {}); l.w = D.w.map(function (x) { return x * 100 / s; }); QT.setLook(ed, i, l); tbStep(); } return; }
      if (D.to != null && D.to !== D.n && QT.move(ed, i, D.k, D.n, D.to, D.k === 'col' ? TB.r : TB.c)) { if (D.k === 'col') TB.c = D.to; else TB.r = D.to; TB.kind = D.k; tbStep(); } else tabDraw();
    }
    h.addEventListener('pointermove', mv); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  }, true);
  // While a sum is written, a tap on another cell puts that cell in it and the caret stays; a pull over cells makes a range.
  (function () {
    var P = null, stop = function (e) { if (e.cancelable) e.preventDefault(); e.stopImmediatePropagation(); };
    function cell(x, y, n) { n = n || document.elementFromPoint(x, y); var d = n && n.closest && n.closest('td, th'); return d && TB.el && TB.el.contains(d) ? { r: d.parentNode.rowIndex, c: d.cellIndex } : null; }
    function on(e) {
      if (!TB || !TB.eq && !P) return; var ty = e.type;
      if (ty === 'pointerdown' && TB.eq) { var q = cell(0, 0, e.target); P = q && !(q.r === TB.r && q.c === TB.c) ? { a: q, t: Date.now() } : null; if (P) { stop(e); tbRef(q); } return; }
      if (!P) return; if (Date.now() - P.t > 700 && P.up) { P = null; return; } stop(e);
      if (ty === 'pointermove' && !P.up) { var z = cell(e.clientX, e.clientY); if (z && !(z.r === TB.r && z.c === TB.c) && (!P.b || z.r !== P.b.r || z.c !== P.b.c)) { P.b = z; tbRef(P.a, z); } }
      if (ty === 'pointerup' || ty === 'pointercancel') { P.up = true; P.t = Date.now(); } if (ty === 'click') P = null;
    }
    ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'touchstart', 'touchmove', 'touchend', 'click'].forEach(function (k) { window.addEventListener(k, on, { capture: true, passive: false }); });
    window.addEventListener('keydown', function (e) { if (!TB || e.isComposing) return; if (TB.eq && (e.key === 'Enter' || e.key === 'Escape')) { stop(e); tbDone(e.key === 'Escape'); } else if (e.key === 'Escape' && TB.card) { stop(e); tbAct('x'); } }, true);
    window.addEventListener('beforeinput', function (e) { if (TB && TB.eq && /^insert(Paragraph|LineBreak)$/.test(e.inputType)) { stop(e); tbDone(); } }, true); // keyboards on Android that send no key
  })();
  // ---- A --- line, tapped while its text is typed in: kind, colour, thickness ----
  function hrLook() { var h = TH && !TH.ed.isDestroyed && QT.hrs(TH.ed.state.doc)[TH.n]; return h ? { p: h.p, l: h.n.attrs.look || {} } : null; }
  function hrPut(k, v) { var q = hrLook(); if (!q) return hrOff(); var l = Object.assign({}, q.l); if (v) l[k] = v; else delete l[k]; if (!l.k && (l.c || l.w || l.s)) l.k = 'line'; if (l.k === 'line' && !l.c && !l.w && !l.s) delete l.k; TH.ed.view.dispatch(TH.ed.state.tr.setNodeMarkup(q.p, null, { look: QT.hrOk(l) })); if (S.canvas) S.canvas.tabStep(TH.ed); hrDraw(); }
  function hrOff() { if (TH) cancelAnimationFrame(TH.raf); TH = null; var b = $('hrBar'); if (b) b.remove(); }
  function hrDraw() {
    var q = hrLook(); if (!q) return hrOff(); var b = tbEl('hrBar', 'hrbar', document.body), l = q.l, K = [['line', 'Solid', '<path d="M2 7h34" stroke-width="2.2"/>'], ['dash', 'Dashed', '<path d="M2 7h34" stroke-width="2.4" stroke-dasharray="6 5"/>'], ['dot', 'Dotted', '<path d="M3 7h34" stroke-width="3.4" stroke-dasharray=".1 6.6"/>'], ['double', 'Double', '<path d="M2 4.5h34M2 9.5h34" stroke-width="1.6"/>'], ['wave', 'Wavy', '<path d="M2 7q3-6 6 0t6 0 6 0 6 0 6 0 6 0" stroke-width="1.8"/>']];
    b.innerHTML = '<div>' + K.map(function (x) { return '<button type="button" data-hk="' + x[0] + '" aria-label="' + x[1] + '" title="' + x[1] + '" aria-pressed="' + ((l.k || 'line') === x[0]) + '"><svg width="38" height="14" viewBox="0 0 38 14" fill="none" stroke="currentColor" stroke-linecap="round">' + x[2] + '</svg></button>'; }).join('') + '<i></i><button type="button" data-hs aria-pressed="' + !!l.s + '">Short</button></div><div>' +
      ['', '#c8452d', '#3d6b4f', '#2f6fd0'].concat(l.c && l.c !== 'ink' && ['#c8452d', '#3d6b4f', '#2f6fd0'].indexOf(l.c) < 0 ? [l.c] : []).map(function (x) { return '<button type="button" class="dot" data-hcl="' + x + '" aria-label="' + (x ? 'Colour ' + x : 'The colour of the text') + '" aria-pressed="' + ((l.c || '') === x) + '"><b style="background:' + (x || 'var(--ink)') + '"></b></button>'; }).join('') + '<button type="button" class="dot" data-hany aria-label="Any colour"><b class="any"></b></button><i></i><button type="button" data-hwd="-1" aria-label="Thinner">−</button><span>' + (l.w || 2) + '</span><button type="button" data-hwd="1" aria-label="Thicker">+</button><i></i><button type="button" data-hx aria-label="Delete this line" title="Delete this line">' + tbIc('del') + '</button></div>';
    TH.key = ''; hrPlace();
  }
  function hrPlace() {
    var d = TH && !TH.ed.isDestroyed && TH.ed.view.dom.isConnected && TH.ed.view.dom.querySelectorAll('hr')[TH.n], b = $('hrBar'); if (!d || !b) return hrOff(); var r = d.getBoundingClientRect(), hi = innerHeight - shKb() - ($('fmtBar').offsetHeight || 0) - 8, k = [r.left, r.top, r.width, hi].join(); if (k === TH.key) return; TH.key = k;
    var h = b.offsetHeight, y = r.bottom + 16; if (y + h > hi) y = r.top - 16 - h; b.style.top = Math.max(8, y) + 'px'; b.style.left = Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, r.left + r.width / 2 - b.offsetWidth / 2)) + 'px';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('#hrBar button'); if (b && TH) { var d = b.dataset, q = hrLook(); if (!q) return hrOff();
      if (d.hk) return hrPut('k', d.hk === 'line' ? '' : d.hk); if (d.hs != null) return hrPut('s', !q.l.s); if (d.hcl != null) return hrPut('c', d.hcl);
      if (d.hwd) return hrPut('w', Math.max(1, Math.min(12, (q.l.w || 2) + +d.hwd))); if (d.hany != null) return colourPop(b, { k: 'hr', get: function () { return q.l.c || '#888888'; }, set: function (z, fin) { if (fin && TH) hrPut('c', z); } });
      if (d.hx != null) { TH.ed.view.dispatch(TH.ed.state.tr.delete(q.p, q.p + 1)); if (S.canvas) S.canvas.tabStep(TH.ed); return hrOff(); } return; }
    var ed = S.canvas && S.canvas.active(); if (!ed || ed.isDestroyed || !ed.view.hasFocus() || !ed.view.dom.contains(e.target)) return;
    var n = -1; [].forEach.call(ed.view.dom.querySelectorAll('hr'), function (h, i) { var r = h.getBoundingClientRect(); if (e.clientX >= r.left - 6 && e.clientX <= r.right + 6 && Math.abs(e.clientY - (r.top + r.bottom) / 2) <= Math.max(11, r.height / 2 + 5)) n = i; }); if (n < 0) return;
    hrOff(); TH = { ed: ed, n: n }; hrDraw(); (function f() { if (!TH) return; TH.raf = requestAnimationFrame(function () { if (TH) { hrPlace(); f(); } }); })();
  }, true);
  document.addEventListener('pointerdown', function (e) { if (!TH || !e.target.closest) return; if (e.target.closest('#hrBar')) return e.preventDefault(); if (!e.target.closest('.tl-colpop, #pop')) hrOff(); }, true);

  // (3.97.5, #353) A heading can't be a line of a list, so making one out of "3. …" takes it out of its list. The number was the
  // list's, not in the words, and was lost: it is written into the words, and what is left of the list below counts on.
  function toHead(ed, level, quiet) {
    var st = ed.state, sl = st.selection, L = [], maps = [];
    if (!ed.isActive('heading', { level: level })) st.doc.nodesBetween(sl.from, sl.to, function (nd, pos, par, i) {
      if (nd.type.name === 'listItem' && par.type.name === 'orderedList' && sl.from <= pos + 1 + nd.firstChild.nodeSize && sl.to >= pos + 1) L.push([pos + 2, (par.attrs.start == null ? 1 : par.attrs.start) + i]);
    });
    function on(e) { maps.push(e.transaction.mapping); }
    if (L.length) ed.on('transaction', on);
    (quiet ? ed.chain() : ed.chain().focus()).toggleHeading({ level: level }).run(); if (!L.length) return; ed.off('transaction', on);
    var tr = ed.state.tr, end = null; L.reverse().forEach(function (q) { // from the last one up; only what did become a heading
      var $p = ed.state.doc.resolve(maps.reduce(function (x, m) { return m.map(x); }, q[0])), at, nx; if ($p.parent.type.name !== 'heading') return;
      if (end === null) { end = at = $p.after(); nx = tr.doc.nodeAt(at); if (nx && nx.type.name === 'orderedList') tr.setNodeMarkup(at, null, Object.assign({}, nx.attrs, { start: q[1] + 1 })); }
      tr.insertText(q[1] + '. ', $p.start());
    });
    if (tr.docChanged) ed.view.dispatch(tr);
  }

  function fmtDo(f, b, ed, quiet) {
    if (/^h[1-6]$/.test(f)) { toHead(ed, +f[1], quiet); if (!quiet) updateFmt(ed); return; }
    function chain() {
      var x = quiet ? ed.chain() : ed.chain().focus();
      if (!(quiet && CHAR_F[f])) return x;
      // The whole box, then back to where the caret was, so a paragraph change next still goes on that line only.
      var sl = ed.state.selection, from = sl.from, to = sl.to;
      setTimeout(function () { try { var n = ed.state.doc.content.size; ed.commands.setTextSelection({ from: Math.min(from, n), to: Math.min(to, n) }); } catch (e) {} }, 0);
      return x.selectAll();
    }
    var c = chain();
    switch (f) {
      case 'justify': c.setTextAlign('justify').run(); break;
      case 'para': c.setParagraph().run(); break;
      case 'hmore': // (3.93.3, #334) the formatting bar has room for one button: it lists H3 to H6
        popAt(b, [3, 4, 5, 6].map(function (l) { return '<button type="button" data-l="' + l + '" aria-pressed="' + ed.isActive('heading', { level: l }) + '">H' + l + '</button>'; }).join(''), function (p) {
          if (!p.dataset.l) return;
          toHead(ed, +p.dataset.l); $('pop').classList.add('hidden'); updateFmt(ed);
        });
        return;
      case 'code': c.toggleCodeBlock().run(); break;
      case 'indent': c.sinkListItem(ed.isActive('taskList') ? 'taskItem' : 'listItem').run(); break;
      case 'outdent': c.liftListItem(ed.isActive('taskList') ? 'taskItem' : 'listItem').run(); break;
      case 'bold': c.toggleBold().run(); break;
      case 'italic': c.toggleItalic().run(); break;
      case 'underline': c.toggleUnderline().run(); break;
      case 'strike': c.toggleStrike().run(); break;
      case 'sup': c.unsetSubscript().toggleSuperscript().run(); break; // (3.73)
      case 'sub': c.unsetSuperscript().toggleSubscript().run(); break;
      case 'table': // (3.73) a table in the text box: add one; inside one, rows and columns
        if (ed.isActive('table')) {
          tabOpen(); // (3.95) its card: rows and columns, sums, look
          return;
        }
        popAt(b, [[2, 2], [3, 3], [4, 3], [3, 5]].map(function (x) { return '<button data-r="' + x[1] + '" data-c="' + x[0] + '">' + x[0] + ' × ' + x[1] + '</button>'; }).join('') + '<span style="width:100%;font-size:12px;color:var(--muted)">columns × rows; the first row is the heading row</span>', function (p) {
          if (!p.dataset.r) return;
          ed.chain().focus().insertTable({ rows: +p.dataset.r, cols: +p.dataset.c, withHeaderRow: true }).run();
          $('pop').classList.add('hidden'); updateFmt(ed);
        });
        return;
      case 'bullet': c.toggleBulletList().run(); break;
      case 'ordered': c.toggleOrderedList().run(); break;
      case 'task': c.toggleTaskList().run(); break;
      case 'quote': c.toggleBlockquote().run(); break;
      case 'left': c.setTextAlign('left').run(); break;
      case 'center': c.setTextAlign('center').run(); break;
      case 'right': c.setTextAlign('right').run(); break;
      case 'clear': c.unsetAllMarks().clearNodes().run(); break;
      case 'highlight': // (3.92.2) the Colours card: the four highlighters, any colour, palettes and My colours
        var hf = ed.state.selection.from, ht = ed.state.selection.to;
        colourPop(b, hlTarget(ed.getAttributes('highlight').color, function (x) { var cw = quiet ? chain() : ed.chain().focus().setTextSelection({ from: hf, to: ht }); if (x) cw.setHighlight({ color: x }).run(); else cw.unsetHighlight().run(); }));
        return;
      case 'color':
        // (3.79) the Colours card: any colour for the words; its first swatch (ink) is the text's own colour again
        var wc = ed.getAttributes('textStyle').color || 'ink', wf = ed.state.selection.from, wt = ed.state.selection.to; // (typing a colour code takes the caret away: the words picked are picked again)
        colourPop(b, { k: 'words', get: function () { return wc; }, set: function (x, done) { if (!done) return; wc = x; var cw = quiet ? chain() : ed.chain().focus().setTextSelection({ from: wf, to: wt }); if (x && x !== 'ink') cw.setColor(x).run(); else cw.unsetColor().run(); } });
        return;
      case 'font':
        // With nothing selected, the font goes on the whole text box.
        var FONTS = allFonts();
        popAt(b, FONTS.map(function (f) { return '<button data-v="' + esc(f[0]) + '" style="font-family:' + esc(f[2]) + ';font-size:16px">' + f[1] + '</button>'; }).join(''), function (p) {
          var ch = chain();
          if (ed.state.selection.empty) ch = ch.selectAll();
          if (p.dataset.v) ch.setFontFamily(p.dataset.v).run(); else ch.unsetFontFamily().run();
          $('pop').classList.add('hidden');
        });
        return;
      case 'size':
        // Any size too (3.18): type a number and Set. With nothing selected, the size goes on the whole text box.
        var curFs = fontSizeOf(ed, ed.getAttributes('textStyle'));
        popAt(b, '<button data-v="14px" style="font-size:13px">Small</button><button data-v="">Normal</button><button data-v="21px" style="font-size:18px">Large</button><button data-v="28px" style="font-size:22px">Huge</button>' +
          '<span style="display:inline-flex;align-items:center;gap:6px;width:100%"><button data-v="dn" aria-label="Smaller">−</button><input type="number" id="fsIn" min="6" max="400" value="' + curFs + '" style="width:64px" aria-label="Text size">' +
          '<button data-v="up" aria-label="Bigger">+</button><button data-v="set" class="primary">Set</button></span>', function (p) {
          var v = p.dataset.v, inp = $('fsIn');
          if (v === 'up' || v === 'dn') { inp.value = Math.max(6, Math.min(400, (+inp.value || curFs) + (v === 'up' ? 2 : -2))); v = 'set'; }
          var ch = chain();
          if (v === 'set') {
            if (ed.isEmpty) ch = ed.chain().focus(); // (3.83.2, A5) an empty box: the size waits for the first letters
            else if (ed.state.selection.empty) ch = ch.selectAll();
            ch.setFontSize(Math.max(6, Math.min(400, +inp.value || curFs)) + 'px').run();
            if (p.dataset.v === 'set') $('pop').classList.add('hidden');
            return;
          }
          if (ed.isEmpty) ch = ed.chain().focus(); // (3.83.2, A5)
          if (v) ch.setFontSize(v).run(); else ch.unsetFontSize().run();
          $('pop').classList.add('hidden');
        });
        $('pop').onpointerdown = null;
        return;
      case 'link':
        var prev = ed.getAttributes('link').href || '';
        popAt(b, '<input type="text" id="linkIn" placeholder="https://…" value="' + esc(prev) + '" style="width:200px"><button data-v="set" class="primary">Set</button>' + (prev ? '<button data-v="rm">Remove</button>' : ''), function (p) {
          var url = $('linkIn').value.trim();
          if (p.dataset.v === 'rm' || !url) chain().extendMarkRange('link').unsetLink().run();
          else chain().extendMarkRange('link').setLink({ href: /^[a-z]+:/i.test(url) ? url : 'https://' + url }).run();
          $('pop').classList.add('hidden');
        });
        $('pop').onpointerdown = null;
        setTimeout(function () { $('linkIn').focus(); }, 30);
        return;
    }
    if (!quiet) updateFmt(ed);
    if (PREF.tool === 'type' && $('tools').classList.contains('opts')) setTool('type'); // the Text card shows what changed
  }

  // ---------- (3.59) Collect: passages from several cards, made into one card ----------
  // Pick words in a card (while typing in it) and tap ＋ Collect (on the formatting bar, or the Text card); do the same in
  // other cards, even in other notes. The bar at the bottom counts them: Make card puts them, in the order collected,
  // in one new card, each followed by a small link back to the card it came from (qn://note/<id>#x,y,w,h&c=<card>: an
  // ordinary link in the text, so nothing new is saved; older versions go to where the card was).
  var COL = [];
  function collectAdd() {
    var pk = S.canvas && S.canvas.pickedText && S.canvas.pickedText();
    if (!pk || !S.cur) { toast('Pick some words in a card first (hold on a word, then drag the handles), then ＋ Collect.', null, null, 5000); return; }
    if (S.canvas.spaceCollect() && S.canvas.canSpace()) { S.canvas.spaceWords({ left: innerWidth / 2 - 165, right: innerWidth / 2 + 165, top: innerHeight * 0.4, bottom: innerHeight * 0.4 }); return; } // (3.104) into the space; All in one card is in its •••
    collectPut([pk]);
  }
  function collectPut(list) { // [{ id: the text box, text }]
    var n = 0; list.forEach(function (pk) {
    var r = S.canvas.boxRect(pk.id) || { x: 0, y: 0, w: 0, h: 0 };
    if (COL.some(function (c) { return c.note === S.cur.id && c.id === pk.id && c.text === pk.text; })) return;
    var src = S.canvas.voiceBoxes().filter(function (x) { return x.id === pk.id; })[0], cw = src ? String(src.md).replace(/[#*_`>\[\]()]/g, '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 4).join(' ') : '';
    COL.push({ note: S.cur.id, title: S.cur.title || 'Untitled', id: pk.id, text: pk.text, r: r, cw: cw }); n++;
    });
    if (!n) { toast('Already collected.'); return; }
    collectBar(); hideToast();
    var bar = $('collectBar'); bar.classList.remove('qn-pulse'); void bar.offsetWidth; bar.classList.add('qn-pulse'); // the count changes on the bar itself (a toast would cover it)
  }
  function collectBar() {
    var bar = $('collectBar');
    if (!COL.length || S.view !== 'note') { bar.classList.add('hidden'); return; }
    bar.innerHTML = '<span>' + COL.length + (COL.length === 1 ? ' passage' : ' passages') + '</span>' +
      '<button type="button" class="primary" data-col="make">Make card</button><button type="button" data-col="undo" aria-label="Take the last one out" title="Take the last one out">↶</button><button type="button" data-col="clear" aria-label="Clear the collection" title="Clear">×</button>';
    bar.classList.remove('hidden');
  }
  $('collectBar').addEventListener('pointerdown', function (e) { if (e.target.closest('button')) e.preventDefault(); }); // keep the words picked
  $('collectBar').addEventListener('click', function (e) {
    var b = e.target.closest('[data-col]'); if (!b) return;
    var a = b.dataset.col;
    if (a === 'undo') { COL.pop(); collectBar(); return; }
    if (a === 'clear') { COL = []; collectBar(); return; }
    if (a === 'make') collectMake();
  });
  function collectMake() {
    if (!COL.length || !S.canvas || !S.cur) return;
    var here = COL.filter(function (c) { return c.note === S.cur.id; }), x, y;
    if (here.length) { // right of the cards they came from, level with the first
      var rs = here.map(function (c) { return S.canvas.boxRect(c.id) || c.r; });
      x = Math.max.apply(null, rs.map(function (r) { return r.x + r.w; })) + 40; y = Math.min.apply(null, rs.map(function (r) { return r.y; }));
    } else { var cv = S.canvas.voiceSpace && S.canvas.voiceSpace(); x = cv ? cv.r + 80 : 40; y = cv ? cv.y : 90; }
    var md = COL.map(function (c) {
      var r = (c.note === S.cur.id && S.canvas.boxRect(c.id)) || c.r, words = c.cw || 'the card';
      var href = 'qn://note/' + encodeURIComponent(c.note) + '#' + [r.x, r.y, r.w, r.h].map(function (v) { return Math.round(v); }).join(',') + '&c=' + c.id;
      var from = c.note === S.cur.id ? '↩ from the card “' + words + '…”' : '↩ from ' + c.title + ' (“' + words + '…”)';
      return c.text + '\n\n[' + from.replace(/[\[\]]/g, '') + '](' + href + ')';
    }).join('\n\n');
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    var card = S.canvas.voiceCard(x, y, md, {});
    var n = COL.length; COL = []; collectBar();
    S.canvas.voiceShow(card.id, 0); saveNow();
    toast('Made one card from ' + n + (n === 1 ? ' passage' : ' passages') + '; each has a link back to its card.', null, null, 5000);
  }

  // ---------- Images: saved to Notes › Attachments in Drive, shown in the note ----------
  var imgInput = document.createElement('input');
  imgInput.type = 'file'; imgInput.accept = 'image/*'; imgInput.className = 'hidden';
  document.body.appendChild(imgInput);
  var imgWhere = 'below';
  function pickImage() {
    if (!S.canvas) return;
    var hasCaret = !!S.canvas.active();
    openSheet('<h2>Add an image</h2><p>Where should it go?</p><div class="pick">' +
      '<button type="button" data-act="page"><b>On the page</b>: move, resize and turn it freely, in front of or behind drawings</button>' +
      (hasCaret ? '<button type="button" data-act="caret">At the cursor</button>' : '') +
      '<button type="button" data-act="beside">Beside the text (side by side)</button>' +
      '<button type="button" data-act="below">Below everything</button>' +
      '<button type="button" data-act="more"><b>Any files</b> on the page (videos, sounds, PDFs…)</button><button type="button" data-act="link"><b>A link</b></button>' +
      '<button type="button" data-act="svg"><b>An SVG</b> as vector paths you can edit</button></div><div class="row"><button type="button" data-act="close">Cancel</button></div>',
    function (act) {
      if (act === 'more') { closeSheet(); addToPage(); return; }
      if (act === 'link') { pasteLink(); return; }
      if (act === 'svg') { closeSheet(); svgIn(); return; } // (3.69)
      if (act !== 'caret' && act !== 'beside' && act !== 'below' && act !== 'page') return;
      imgWhere = act; closeSheet();
      imgInput.value = ''; imgInput.click();
    });
  }
  imgInput.onchange = async function () {
    var f = (this && this.files && this.files[0]) || (imgInput.files && imgInput.files[0]); // also called with a file from Add to the page
    if (!f || !S.canvas) return;
    if (!navigator.onLine || (Drive.isOffline && Drive.isOffline())) { toast('Images can be added while online (they are saved in Drive).'); return; }
    if (!Drive.signedIn()) { toast('Sign in to Google first (tap the sync button at the top).'); return; }
    toast('Adding the image…', null, null, 60000);
    try {
      var blob = await shrinkImage(f);
      var ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/gif' ? 'gif' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      var name = await saveMedia(blob, ext);
      if (imgWhere === 'page') {
        var dims = await new Promise(function (res) { var im = new Image(); im.onload = function () { res([im.naturalWidth || 400, im.naturalHeight || 300]); }; im.onerror = function () { res([400, 300]); }; im.src = imgCache[name]; });
        S.canvas.placeImage('Attachments/' + encodeURIComponent(name), dims[0], dims[1]);
      } else S.canvas.insertImage('Attachments/' + encodeURIComponent(name), imgWhere);
      hideToast();
    } catch (e) { toast(e.code === 'auth' ? 'Your Google sign-in ran out. Tap the sync button, then try again.' : 'The image could not be added: ' + (e.message || e)); }
  };
  async function attachmentsFolder() {
    var t = tree(), root = rootId();
    if (!root) { await sync.run(); root = rootId(); }
    var hit = Object.keys(t).filter(function (k) { return t[k].name === 'Attachments' && t[k].parentId === root; })[0];
    if (hit) return hit;
    attIndex = null;
    return sync.createFolder('Attachments', root);
  }
  // ---------- Fonts (3.27.1, #81) ----------
  // Six fonts come with the app and work offline. More: put font files (.ttf, .otf, .woff, .woff2) in the Fonts folder
  // inside the main folder in Drive (or add them from Settings › Fonts). Each is copied to this device once, so it
  // works offline too, and shows in every font list (text boxes and Text art).
  var CORE_FONTS = [['', 'Sans (standard)', 'var(--font)'], ['Lora, serif', 'Serif', 'Lora, serif'], ['"JetBrains Mono", monospace', 'Mono', '"JetBrains Mono", monospace'],
    ['Caveat, cursive', 'Handwriting', 'Caveat, cursive'], ['"Permanent Marker", cursive', 'Marker', '"Permanent Marker", cursive'], ['"Playfair Display", serif', 'Display', '"Playfair Display", serif']];
  var userFonts = [], FONT_EXT = /\.(ttf|otf|woff2?)$/i, fontsDone = {}, fontsChecked = 0;
  function fontFamilyOf(file) {
    return file.replace(FONT_EXT, '').replace(/[-_ ]?(Regular|Book|Normal|Roman|VariableFont.*)$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim() || file;
  }
  function fontCss(f) { return '"' + f.family.replace(/"/g, '') + '", sans-serif'; }
  function allFonts() { return CORE_FONTS.concat(userFonts.map(function (f) { return [fontCss(f), f.family, fontCss(f)]; })); }
  async function addFontFace(file, buf) {
    if (fontsDone[file]) return;
    var fam = fontFamilyOf(file);
    try { var ff = new FontFace(fam.replace(/"/g, ''), buf); await ff.load(); document.fonts.add(ff); } catch (e) { return; } // not a font after all
    fontsDone[file] = 1;
    if (!userFonts.some(function (f) { return f.family === fam; })) userFonts.push({ family: fam, file: file });
    userFonts.sort(function (a, b) { return a.family.localeCompare(b.family); });
  }
  function fontKey(file) { return new Request(location.origin + '/qn-font/' + encodeURIComponent(file)); }
  async function fontsFolder(make) {
    var t = tree(), root = rootId();
    if (!root) return null;
    var hit = Object.keys(t).filter(function (k) { return t[k].name === 'Fonts' && t[k].parentId === root; })[0];
    return hit || (make ? sync.createFolder('Fonts', root) : null);
  }
  async function loadFonts(fromDrive) {
    var cache = null; try { cache = await caches.open('qn-fonts'); } catch (e) {}
    if (cache) { // what is on this device already: at once, online or not
      var keys = await cache.keys();
      for (var i = 0; i < keys.length; i++) {
        var file = decodeURIComponent(keys[i].url.split('/qn-font/')[1] || ''); if (!file) continue;
        var r = await cache.match(keys[i]); if (r) await addFontFace(file, await r.arrayBuffer());
      }
    }
    if (!fromDrive || Drive.demo && !Drive.list) return;
    var fid = await fontsFolder(false); if (!fid) return;
    var list = (await Drive.list(fid)).filter(function (f) { return FONT_EXT.test(f.name); });
    for (var j = 0; j < list.length; j++) {
      if (fontsDone[list[j].name]) continue;
      try {
        var blob = await Drive.readBlob(list[j].id), buf = await blob.arrayBuffer();
        if (cache) await cache.put(fontKey(list[j].name), new Response(buf.slice(0), { headers: { 'Content-Type': 'font/' + list[j].name.split('.').pop().toLowerCase() } }));
        await addFontFace(list[j].name, buf);
      } catch (e) { if (e.code === 'auth' || e.code === 'offline') return; }
    }
    // Fonts taken out of the Drive folder go from this device too.
    if (cache) {
      var names = {}; list.forEach(function (f) { names[f.name] = 1; });
      var ks = await cache.keys();
      for (var k = 0; k < ks.length; k++) { var fn = decodeURIComponent(ks[k].url.split('/qn-font/')[1] || ''); if (fn && !names[fn]) await cache.delete(ks[k]); }
    }
    fontsChecked = Date.now();
  }
  function fontsFromDriveSoon() { // once the main folder is known; then again at most every 10 minutes
    if (Date.now() - fontsChecked < 10 * 60 * 1000) return;
    if (!rootId()) { setTimeout(fontsFromDriveSoon, 4000); return; }
    fontsChecked = Date.now();
    loadFonts(true).catch(function () { fontsChecked = 0; });
  }
  loadFonts(false).catch(function () {});
  setTimeout(fontsFromDriveSoon, 2500);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') fontsFromDriveSoon(); });
  var fontInput = document.createElement('input');
  fontInput.type = 'file'; fontInput.multiple = true; fontInput.accept = '.ttf,.otf,.woff,.woff2,font/*'; fontInput.className = 'hidden';
  document.body.appendChild(fontInput);
  fontInput.addEventListener('change', async function () {
    var files = Array.prototype.slice.call(fontInput.files || []).filter(function (f) { return FONT_EXT.test(f.name); }); fontInput.value = '';
    if (!files.length) { toast('Those aren’t font files (.ttf, .otf, .woff or .woff2).'); return; }
    try {
      if (!rootId()) await sync.run();
      var fid = await fontsFolder(true), have = {};
      (await Drive.list(fid)).forEach(function (f) { have[f.name] = 1; });
      for (var i = 0; i < files.length; i++) {
        if (!have[files[i].name]) await Drive.upload(files[i].name, fid, files[i], files[i].type || 'application/octet-stream');
        var buf = await files[i].arrayBuffer();
        try { var c = await caches.open('qn-fonts'); await c.put(fontKey(files[i].name), new Response(buf.slice(0))); } catch (e) {}
        await addFontFace(files[i].name, buf);
      }
      toast(files.length === 1 ? 'Font added: ' + fontFamilyOf(files[0].name) : files.length + ' fonts added');
      if ($('sheet') && $('sheet').querySelector('[data-act="addfont"]')) settingsSheet();
    } catch (e) { toast(e.code === 'auth' ? 'Your Google sign-in ran out. Tap the sync button, then try again.' : 'The font could not be added: ' + (e.message || e)); }
  });
  function fontsHtml() {
    return '<div class="set"><b>Fonts</b><p>Built in, and work offline: ' + CORE_FONTS.map(function (f) { return '<span style="font-family:' + esc(f[2]) + '">' + f[1].replace(' (standard)', '') + '</span>'; }).join(', ') + '.</p>' +
      '<p>Your own: put font files (.ttf, .otf, .woff) in Drive › ' + esc(sync.rootName()) + ' › Fonts, or add them here. Each is kept on this device too, so it works offline.</p>' +
      (userFonts.length ? '<p>' + userFonts.map(function (f) { return '<span style="font-family:' + esc(fontCss(f)) + ';font-size:17px">' + esc(f.family) + '</span>'; }).join(' · ') + '</p>' : '') +
      '<button type="button" data-act="addfont">Add font files</button>' +
      // (3.34) What text looks like when nothing else is chosen: all text boxes, new and old.
      '<p style="margin-top:12px !important">Default text (every note)</p><div class="pick" style="margin:0">' +
      allFonts().map(function (f) { var on = (PREF.defFont || '') === f[0]; return '<button type="button" data-act="deffont" data-v="' + esc(f[0]) + '" aria-pressed="' + on + '" style="font-family:' + esc(f[2]) + '">' + (on ? '◉ ' : '○ ') + esc(f[1].replace(' (standard)', '')) + '</button>'; }).join('') + '</div>' +
      '<div class="pick" style="margin:6px 0 0">' + [[15, 'Small'], [17, 'Normal'], [19, 'Large'], [22, 'Larger']].map(function (o) { var on = (PREF.defSize || 17) === o[0]; return '<button type="button" data-act="defsize" data-v="' + o[0] + '" aria-pressed="' + on + '">' + (on ? '◉ ' : '○ ') + o[1] + ' (' + o[0] + ')</button>'; }).join('') + '</div></div>';
  }
  function applyTextDefault() {
    var r = document.documentElement.style;
    if (PREF.defFont) r.setProperty('--qn-font', PREF.defFont); else r.removeProperty('--qn-font');
    if (PREF.defSize && PREF.defSize !== 17) r.setProperty('--qn-fs', PREF.defSize + 'px'); else r.removeProperty('--qn-fs');
    if (S.canvas && S.canvas.redraw) S.canvas.redraw();
  }
  // Photos from a phone camera are huge: keep them sharp on screen but small in Drive (longest side 4000 px, 3.67 #224).
  // ---------- Files on the page: saved once in Attachments, named by what is in them (3.20) ----------
  // The same picture, video or PDF added to several notes (or twice to one) is one file in Drive; notes only point to it.
  // (3.39, #107) A file goes on the page at once; it is copied to Drive in the background. Until it is there it waits
  // on this phone (in the browser's storage, so closing the app doesn't lose it) and is sent at the next chance.
  var upPending = {}, UPC = 'qn-uploads';
  async function saveMedia(blob, ext) {
    var buf = await blob.arrayBuffer(), dig = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
    var name = Array.prototype.map.call(dig.slice(0, 12), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('') + '.' + ext;
    if (!imgCache[name]) imgCache[name] = URL.createObjectURL(blob);
    try { if (window.caches) await (await caches.open(UPC)).put('/up/' + name, new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } })); } catch (e) {}
    upMedia(name, blob);
    return name;
  }
  function upMedia(name, blob) {
    if (upPending[name]) return upPending[name];
    upStatus();
    return (upPending[name] = (async function () {
      var map = await attachments();
      if (!map[name]) { var made = await Drive.upload(name, await attachmentsFolder(), blob, blob.type || 'application/octet-stream'); map[name] = made.id; }
      try { if (window.caches) await (await caches.open(UPC)).delete('/up/' + name); } catch (e) {}
    })().catch(function () { /* stays waiting; tried again when online / on the next start */ }).then(function () { delete upPending[name]; upStatus(); }));
  }
  function upStatus() {
    var k = Object.keys(upPending).length;
    if (k) toast(k === 1 ? 'Copying a file to Drive…' : 'Copying ' + k + ' files to Drive…', null, null, 600000);
    else if (S.upToast) hideToast();
    S.upToast = !!k;
  }
  async function resumeUploads() {
    if (!window.caches || !navigator.onLine || !Drive.signedIn()) return;
    try {
      var c = await caches.open(UPC), keys = await c.keys();
      for (var i = 0; i < keys.length; i++) { var nm = decodeURIComponent(keys[i].url.split('/up/')[1] || ''); var r = await c.match(keys[i]); if (nm && r) { var b = await r.blob(); if (!imgCache[nm]) imgCache[nm] = URL.createObjectURL(b); upMedia(nm, b); } }
    } catch (e) {}
  }
  window.addEventListener('online', function () { setTimeout(resumeUploads, 3000); });
  setTimeout(resumeUploads, 8000);
  var mediaInput = document.createElement('input');
  mediaInput.type = 'file'; mediaInput.multiple = true; mediaInput.className = 'hidden'; // any files, several at once (3.21)
  document.body.appendChild(mediaInput);
  // The Add button: straight to choosing files; the app works out what each one is. A link: hold the button (or the
  // ••• menu), and the link copied last goes on the page.
  // Holding the Add button: the link copied last goes on the page.
  var addHeld = false, addTimer = 0;
  document.addEventListener('pointerdown', function (e) {
    var b = e.target.closest && e.target.closest('#tools [data-act="image"]'); if (!b) return;
    addHeld = false; clearTimeout(addTimer);
    addTimer = setTimeout(function () { addHeld = true; if (navigator.vibrate) navigator.vibrate(15); pasteLink(); }, 550);
  }, true);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { document.addEventListener(t, function () { clearTimeout(addTimer); }, true); });
  // The Add button (3.22): files from the device, or Serendipity notes (a whole note, or a part of one).
  function addToPage() {
    if (!S.canvas) return;
    if (!$('layersPanel').classList.contains('hidden')) { $('layersPanel').classList.add('hidden'); layersBtn(); } // one panel at a time
    // (3.43, #143) next to the image button that is on screen (in Workspaces the old rail's copy is hidden, at 0,0)
    var imgBtn = Array.prototype.filter.call(document.querySelectorAll('#tools [data-act="image"]'), function (e) { var r = e.getBoundingClientRect(); return r.width && r.height; })[0] || document.querySelector('#tools [data-act="image"]');
    popAt(imgBtn, '<button data-v="image">Add image…</button><button data-v="files">Files from the device</button><button data-v="notes">Serendipity notes</button>', function (b) { // (3.44.1, #192) Add image moved here from the ••• menu: it asks where the picture goes
      $('pop').classList.add('hidden');
      if (b.dataset.v === 'image') pickImage();
      else if (b.dataset.v === 'files') { mediaInput.value = ''; mediaInput.click(); }
      else startImport();
    });
  }
  // ---- Bringing a note, or part of one, into this note: choose it in the list, open it, select a part or not ----
  function startImport() {
    if (!S.cur) return;
    S.importTo = { id: S.cur.id, title: S.cur.title || 'Untitled' };
    closeNote(); showList(); renderImportBar();
  }
  function renderImportBar() {
    var bar = $('importBar');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'importBar'; document.body.appendChild(bar);
      bar.addEventListener('click', function (e) {
        var b = e.target.closest('[data-imp]'); if (!b) return;
        if (b.dataset.imp === 'cancel') return endImport(null);
        var box = S.canvas && S.canvas.ink && S.canvas.ink().selBox ? S.canvas.ink().selBox() : null;
        var t = 'qn://note/' + encodeURIComponent(S.cur.id) + (box ? '#' + [box.x, box.y, box.w, box.h].map(function (v) { return Math.round(v); }).join(',') : '');
        endImport({ link: t, kind: b.dataset.imp });
      });
    }
    var I = S.importTo;
    if (!I) { bar.classList.add('hidden'); bar.dataset.mode = ''; return; }
    bar.classList.remove('hidden');
    if (S.view === 'note' && S.cur && !(S.cur.id === I.id)) {
      bar.dataset.mode = '';
      bar.innerHTML = '<span>Bring <b>' + (S.canvas && S.canvas.ink().selBox() ? 'the part selected' : 'this whole note') + '</b> into “' + esc(I.title) + '” <small>(use Select to pick a part)</small></span>' +
        '<button type="button" data-imp="note" class="primary">As a live picture</button><button type="button" data-imp="card">As a link</button><button type="button" data-imp="cancel">Cancel</button>';
    } else {
      // Searching right here (3.22): it searches the notes list underneath, titles and text.
      if (bar.dataset.mode !== 'list') {
        bar.innerHTML = '<span>Choose a note to bring into “' + esc(I.title) + '”</span><input type="search" id="impQ" placeholder="Search notes" aria-label="Search notes"><button type="button" data-imp="cancel">Cancel</button>';
        $('impQ').value = S.q || '';
        $('impQ').addEventListener('input', function () { $('q').value = S.q = this.value; renderList(); });
      }
    }
    bar.dataset.mode = S.view === 'note' && S.cur && S.cur.id !== I.id ? 'note' : 'list';
  }
  setInterval(function () { if (S.importTo && S.view === 'note') { var t = $('importBar') && $('importBar').querySelector('b'); var now = S.canvas && S.canvas.ink().selBox() ? 'the part selected' : 'this whole note'; if (t && t.textContent !== now) renderImportBar(); } }, 400);
  function endImport(res) {
    var I = S.importTo; S.importTo = null; renderImportBar();
    if (S.q) { $('q').value = S.q = ''; }
    var target = I && noteById(I.id); if (!target) return;
    if (S.cur !== target) openNote(target);
    if (res) setTimeout(function () { placeNoteLink(res.link, res.kind); }, 350);
  }
  // (3.69) SVG in and out: an SVG's shapes become vector paths (Add › An SVG, the note's menu, the Vector card, or SVG code
  // pasted by holding the Add button); the drawing (or, from Select, the picked things) saved as an SVG file.
  var svgInput = document.createElement('input'); svgInput.type = 'file'; svgInput.accept = '.svg,image/svg+xml'; svgInput.style.display = 'none'; document.body.appendChild(svgInput);
  function svgBring(text) {
    if (!S.canvas || !S.canvas.ink()) return;
    if (PREF.tool !== 'lasso') setTool('lasso'); // brought in picked, ready to move or size
    S.canvas.ink().importSvg(text);
  }
  function svgIn() { if (!S.canvas) return; svgInput.value = ''; svgInput.click(); }
  svgInput.onchange = function () {
    var f = svgInput.files && svgInput.files[0]; if (!f) return;
    if (f.size > 8 * 1024 * 1024) { toast('That SVG is too big to bring in (over 8 MB).'); return; }
    var fr = new FileReader(); fr.onload = function () { svgBring(String(fr.result || '')); }; fr.onerror = function () { toast('That file could not be read.'); }; fr.readAsText(f);
  };
  document.addEventListener('paste', function (e) { // Ctrl+V of SVG code on the page (not while typing somewhere)
    if (!S.canvas || !S.cur) return;
    var a = document.activeElement; if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    var t = e.clipboardData && e.clipboardData.getData('text/plain'); if (!t || !/<svg[\s>]/i.test(t)) return;
    e.preventDefault(); svgBring(t);
  });
  function svgOut() { if (S.canvas && S.canvas.ink()) S.canvas.ink().exportSvg('page', (S.cur && S.cur.title) || 'Drawing'); }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-svgin], [data-svgout]'); if (!b) return;
    if (b.hasAttribute('data-svgin')) svgIn(); else svgOut();
  });
  async function pasteLink() {
    if (!S.canvas) return;
    var t = '';
    try { t = (await navigator.clipboard.readText()) || ''; } catch (e) {}
    t = t.trim() || S.copiedLink || ''; // (the clipboard may be out of reach; a link copied in the app still works)
    if (/<svg[\s>]/i.test(t)) return svgBring(t); // (3.69) SVG code: its shapes as vector paths
    if (/^qn:\/\//.test(t)) return placeNoteLink(t);
    if (!/^https?:\/\/\S+$/i.test(t) && !/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t)) return linkSheet(t);
    if (!/^https?:/i.test(t)) t = 'https://' + t;
    askLinkMode(t);
  }
  // How a web link shows (#71): asked every time; select the link later to change it.
  var LINKMODES = { link: [360, 84], web: [640, 440], thumb: [360, 270] };
  function askLinkMode(u) {
    var host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (e) {}
    openSheet('<h2>How should this link show?</h2><p style="margin:0 0 8px">' + esc(host || u) + '</p>' +
      '<div class="pick" style="margin:0">' +
      '<button type="button" data-act="lm" data-v="link"><b>Link card</b>: a small card; tap it to open the page in your browser.</button>' +
      '<button type="button" data-act="lm" data-v="web"><b>The page in a window</b>: the page itself, live on the canvas (some sites refuse to be shown this way).</button>' +
      '<button type="button" data-act="lm" data-v="thumb"><b>A picture of the page</b>: a small snapshot on the canvas; tap it to open the page. The address is sent to a free screenshot service to make it.</button></div>' +
      '<p style="margin-top:8px">You can change this later: select the link and tap its mode button.</p>' +
      '<div class="row"><button type="button" data-act="close">Cancel</button></div>',
    function (act, b) {
      if (act !== 'lm') return;
      var m = b.dataset.v; closeSheet();
      S.canvas.placeMedia({ src: u, mk: m }, LINKMODES[m][0], LINKMODES[m][1]);
    });
  }
  function linkSheet(pre) {
    openSheet('<form><h2>Add a link</h2><input name="u" type="text" inputmode="url" autocapitalize="off" placeholder="https://…" autofocus required value="' + esc(pre && pre.length < 400 ? pre : '') + '">' +
      '<p class="err"></p><div class="row"><button type="button" data-act="close">Cancel</button><button type="submit" class="primary">Add</button></div></form>',
    null, function (e) {
      var u = String(e.target.u.value || '').trim();
      if (/^qn:\/\//.test(u)) { closeSheet(); return placeNoteLink(u); }
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      try { new URL(u); } catch (er) { return sheetError('That doesn\'t look like a web address.'); }
      closeSheet(); askLinkMode(u);
    });
  }
  mediaInput.onchange = async function () {
    var files = Array.prototype.slice.call(mediaInput.files || []);
    if (!files.length || !S.canvas) return;
    var dy = 0, n = 0;
    if (!navigator.onLine || !Drive.signedIn()) toast('Added here; copied to Drive when you are online and signed in.');
    for (var i = 0; i < files.length; i++) {
      var f = files[i], ext = (f.name.split('.').pop() || 'bin').toLowerCase().slice(0, 5), ttl = f.name.replace(/\.[^.]+$/, '');
      if (files.length > 1) toast('Adding ' + (i + 1) + ' of ' + files.length + '…', null, null, 600000);
      try {
        if (f.type === 'application/pdf' || ext === 'pdf') { dy += await addPdf(f, ttl, dy); n++; continue; }
        if (/^image\//.test(f.type)) {
          var blob = await shrinkImage(f), iext = blob.type === 'image/png' ? 'png' : blob.type === 'image/gif' ? 'gif' : blob.type === 'image/webp' ? 'webp' : 'jpg';
          var iname = await saveMedia(blob, iext), dim = [800, 600];
          try { var bmp = await createImageBitmap(blob); dim = [bmp.width, bmp.height]; } catch (e) {}
          dy += S.canvas.placeMedia({ src: 'Attachments/' + encodeURIComponent(iname) }, dim[0], dim[1], dy) + 24; n++; continue;
        }
        var name = await saveMedia(f, ext), src = 'Attachments/' + encodeURIComponent(name);
        if (/^video\//.test(f.type)) {
          var dims = await new Promise(function (res) { var v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = function () { res([v.videoWidth || 640, v.videoHeight || 360]); }; v.onerror = function () { res([640, 360]); }; v.src = imgCache[name]; });
          dy += S.canvas.placeMedia({ src: src, mk: 'video', ttl: ttl }, dims[0], dims[1], dy) + 24;
        } else if (/^audio\//.test(f.type)) dy += S.canvas.placeMedia({ src: src, mk: 'audio', ttl: ttl }, 360, 96, dy) + 24;
        else dy += S.canvas.placeMedia({ src: src, mk: 'file', ttl: f.name }, 320, 72, dy) + 24; // any other file: a card that opens it
        n++;
      } catch (e) { toast(e.code === 'auth' ? 'Your Google sign-in ran out. Tap the sync button, then try again.' : f.name + ' could not be added: ' + (e.message || e)); return; }
    }
    upStatus(); if (!S.upToast) hideToast();
  };
  // A PDF: kept once as it is, and each page shown on the page as a sheet to write on (one under another).
  var PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/';
  async function addPdf(f, ttl, dy0) {
    toast('Opening the PDF…', null, null, 600000);
    var lib = await import(PDFJS + 'pdf.min.mjs');
    lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    var pdfName = await saveMedia(f, 'pdf'), doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    var n = Math.min(doc.numPages, 200), dy = dy0 || 0;
    // Long PDFs are drawn smaller so the canvas stays fast: full size up to 40 pages, then 1000px wide (to 100), then 800px.
    var maxW = n > 100 ? 800 : n > 40 ? 1000 : 1400, maxSc = n > 100 ? 1.2 : n > 40 ? 1.5 : 2.2;
    for (var i = 1; i <= n; i++) {
      toast('Page ' + i + ' of ' + n + '…', null, null, 600000);
      var pg = await doc.getPage(i), vp0 = pg.getViewport({ scale: 1 }), sc = Math.min(maxSc, maxW / vp0.width), vp = pg.getViewport({ scale: sc });
      var cv = document.createElement('canvas'); cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
      var g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
      await pg.render({ canvasContext: g, viewport: vp }).promise;
      var jpg = await new Promise(function (r) { cv.toBlob(r, 'image/jpeg', 0.86); });
      var name = await saveMedia(jpg, 'jpg');
      var h = S.canvas.placeMedia({ src: 'Attachments/' + encodeURIComponent(name), mk: 'pdf', pg: i, of: 'Attachments/' + encodeURIComponent(pdfName), ttl: ttl }, vp0.width, vp0.height, dy);
      dy += h + 24;
    }
    if (doc.numPages > n) toast('The first ' + n + ' pages are on the page (the PDF has ' + doc.numPages + ').');
    return dy - (dy0 || 0);
  }
  async function shrinkImage(file) {
    if (/gif|svg/.test(file.type) || !window.createImageBitmap) return file;
    try {
      var bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      var MAX = 4000, // (3.67, #224) was 2000: pictures looked soft at high zoom
          k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      if (k === 1 && file.size < 1500000) return file;
      var c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      var png = file.type === 'image/png';
      var out = await new Promise(function (r) { c.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.85); });
      return out && out.size < file.size ? out : file;
    } catch (e) { return file; }
  }

  // ---------- Voice notes (3.53): talk while walking; each spurt of thought becomes a card ----------
  // One recording per walk, paused and resumed. Each short pause sends what was said since the last one to the engine
  // chosen in Settings › Voice notes, written in Roman Hinglish. A longer pause or "agla point" starts a new card,
  // "naya column" a new column, "new recording" a new recording; "connect to <words>" joins this card to the earlier
  // card those words match (a connector, or the card moved beside it). Cards stack in columns (so many per column)
  // from the chosen place. The recording goes to Drive › Attachments (Opus, about 16 kbps, about 7 MB an hour) and each
  // card remembers its part (▶ on the card). Keys and the usage counts stay on this device.
  var VKEY = 'qn-voice-keys', VUSE = 'qn-voice-use', VLIVE = 'qn-voice-live';
  var VENG = {
    // What to keep in mind with each (checked Dec 2026): where the audio goes and what is done with it, limits, cost, quirks.
    gemini: { name: 'Gemini', long: 'Gemini (key from Google AI Studio)', pick: 'key from Google AI Studio; free', key: true, mind: {
      data: 'Audio goes to Google. On the free tier Google uses it and the text to improve its products, and people may read it (not if billing is turned on for the key).',
      limits: 'Free-tier limits are set by Google per project and can change; the free tier can be slow at busy times.',
      cost: 'Free (turning on billing for the key makes it paid).', spell: 'Asked to write Roman Hinglish.' } },
    groq: { name: 'Groq Whisper', long: 'Groq (Whisper)', pick: 'key from Groq; free', key: true, mind: {
      data: 'Audio goes to Groq in the US. Not used for training; not kept by default, but it may be logged up to 30 days for troubleshooting unless Zero Data Retention is on (console.groq.com › Data Controls).',
      limits: 'Free: 8 hours of audio and 2,000 requests a day, 20 a minute.',
      cost: 'Free tier, no card.', spell: 'Whisper may write Hindi in Devanagari; it is turned into Roman letters here.' } },
    chrome: { name: 'Phone speech', long: 'Phone speech (Chrome, no key)', pick: 'no key; recording kept where the phone allows', key: false, mind: {
      data: 'Audio goes to Google’s speech servers (Google’s privacy policy applies).',
      limits: 'No published limit. On Android it stops after each phrase and is started again. The app tries three ways to keep the recording next to it (plain mic alongside, one shared stream, words only) and remembers the one that works on this phone; with words only, ▶ doesn’t show.',
      cost: 'Free, no key.', spell: 'Words show as you speak. Hindi comes in Devanagari and is turned into Roman letters here, so spellings can look stiff.' } },
    sarvam: { name: 'Sarvam', long: 'Sarvam (Saaras v3)', pick: 'key from Sarvam; ₹30 an hour', key: true, mind: {
      data: 'Audio goes to Sarvam, processed and stored in India. Not used for training; deleted after processing unless you ask Sarvam to keep it.',
      limits: 'Paid usage; no daily cap for this use.',
      cost: '₹30 an hour of audio, by the second (new accounts get free credit).', spell: 'Writes Roman Hinglish itself.' } }
  };
  function vOpt() {
    var o = PREF.voice || {};
    return { eng: VENG[o.eng] ? o.eng : 'gemini', perCol: +o.perCol || 5, gap: +o.pgap || 0, // (3.56, #218) a pause no longer starts a new card unless chosen in Settings (`pgap`; the old `gap` is left unused) link: o.link || 'line', lower: o.lower !== false, raise: o.raise || 'say',
      keep: o.keep !== false, del: +o.del || 0, buzz: o.buzz == null ? 5 : +o.buzz, idle: o.idle == null ? 3 : +o.idle, pocket: o.pocket !== false,
      gm: o.gm || 'gemini-flash-latest', gq: o.gq || 'whisper-large-v3', bar: o.bar || 'auto', way: VWAYS[o.way] ? o.way : 'auto', lang: o.lang || 'hi-IN', rate: o.rate == null ? 30 : +o.rate };
  }
  function vKeys() { try { return JSON.parse(localStorage.getItem(VKEY)) || {}; } catch (e) { return {}; } }
  function vDay() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function vUse() { try { return JSON.parse(localStorage.getItem(VUSE)) || {}; } catch (e) { return {}; } }
  function vUseAdd(eng, sec) {
    var u = vUse(), day = vDay(), mon = day.slice(0, 7), x = u[eng] || {};
    if (x.day !== day) { x.day = day; x.dayS = 0; }
    if (x.mon !== mon) { x.mon = mon; x.monS = 0; }
    x.dayS += sec; x.monS += sec; x.allS = (x.allS || 0) + sec; x.n = (x.n || 0) + 1; u[eng] = x;
    try { localStorage.setItem(VUSE, JSON.stringify(u)); } catch (e) {}
  }
  function vHm(sec) { sec = Math.round(sec || 0); var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? h + ' h ' + m + ' min' : m ? m + ' min' : sec + ' s'; }
  function vMind(eng, full) { // the short version for the walking screen; the full one for Settings
    var m = VENG[eng].mind;
    return full ? '<small><b>Data:</b> ' + esc(m.data) + '</small><small><b>Limits:</b> ' + esc(m.limits) + '</small><small><b>Cost:</b> ' + esc(m.cost) + '</small><small><b>Writing:</b> ' + esc(m.spell) + '</small>'
      : 'Data: ' + m.data + ' Limits: ' + m.limits;
  }
  function vUseLine(eng) { // which engine is listening and what it has used: shown on the walking screen and in Settings
    var u = vUse()[eng] || {}, day = vDay(), o = vOpt(), dS = u.day === day ? u.dayS : 0, mS = u.mon === day.slice(0, 7) ? u.monS : 0;
    var t = VENG[eng].name + ': today ' + vHm(dS) + ', this month ' + vHm(mS);
    if (eng === 'sarvam') t += ' · ₹' + (mS / 3600 * o.rate).toFixed(2) + ' this month, ₹' + ((u.allS || 0) / 3600 * o.rate).toFixed(2) + ' in all';
    else if (eng === 'groq') t += ' · ' + vHm(Math.max(0, 28800 - dS)) + ' of free audio left today';
    else t += ' · free';
    return t;
  }

  // ---- Devanagari to Roman Hinglish (Phone speech gives Hindi in Devanagari; any engine's stray Devanagari too) ----
  var DVC = { 'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n', 'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
    'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n', 'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
    '\u0958': 'q', '\u0959': 'kh', '\u095A': 'gh', '\u095B': 'z', '\u095C': 'd', '\u095D': 'dh', '\u095E': 'f', '\u095F': 'y' };
  var DVN = { 'क': 'q', 'ख': 'kh', 'ग': 'gh', 'ज': 'z', 'ड': 'd', 'ढ': 'dh', 'फ': 'f' }; // with the nukta dot
  var DVV = { 'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au', 'ऑ': 'o', 'ऍ': 'e' };
  var DVM = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
  function romWord(w) {
    w = w.replace(/ज\u094Dञ/g, '\u0001');
    var u = [], i, ch;
    for (i = 0; i < w.length; i++) {
      ch = w[i];
      if (ch === '\u0001') { u.push({ c: 'gy', v: null }); continue; }
      if (DVC[ch]) { var c = DVC[ch]; if (w[i + 1] === '\u093C') { c = DVN[ch] || c; i++; } u.push({ c: c, v: null }); continue; }
      if (DVM[ch] && u.length && u[u.length - 1].c) { u[u.length - 1].v = DVM[ch]; continue; }
      if (ch === '\u094D' && u.length && u[u.length - 1].c) { u[u.length - 1].v = ''; continue; }
      if (DVV[ch]) { u.push({ vow: DVV[ch] }); continue; }
      if (ch === 'ं' || ch === 'ँ') { u.push({ sign: 'n' }); continue; }
      if (ch === 'ः') { u.push({ sign: 'h' }); continue; }
      if (ch === '।' || ch === '॥') { u.push({ raw: '.' }); continue; }
      if (ch >= '०' && ch <= '९') { u.push({ raw: String(ch.charCodeAt(0) - 0x966) }); continue; }
    }
    function has(x) { return !!x && (x.vow || x.sign || (x.c && (x.v === null ? x.dec !== '' : x.v !== ''))); }
    for (i = u.length - 1; i >= 0; i--) { // the hidden "a" after a consonant: dropped at the end and between vowels (lagta, karna, samajhna)
      var x = u[i]; if (!x.c || x.v !== null) continue;
      var nx = u[i + 1], pv = u[i - 1];
      if (!nx || nx.raw) x.dec = i === 0 ? 'a' : '';
      else if (nx.c && has(nx) && pv && (pv.vow || pv.sign || (pv.c && pv.v !== ''))) x.dec = '';
      else x.dec = 'a';
    }
    return u.map(function (x, k) {
      if (x.raw) return x.raw;
      if (x.vow) return x.vow;
      if (x.sign) return x.sign === 'n' && u[k + 1] && /^(p|b|bh|m)$/.test(u[k + 1].c || '') ? 'm' : x.sign;
      return x.c + (x.v === null ? x.dec : x.v);
    }).join('');
  }
  var DVW = { yah: 'yeh', vah: 'woh', vo: 'woh', men: 'mein', bat: 'baat', hamen: 'hamein', tumhen: 'tumhein', unhen: 'unhein' }; // a few words as they are usually typed
  function vRoman(t) { return String(t || '').replace(/[\u0900-\u097F]+/g, function (w) { var r = romWord(w).replace(/chchh/g, 'cchh'); return DVW[r] || r; }).replace(/\s+/g, ' ').trim(); }

  // ---- The engines: a short piece of speech (16 kHz WAV) in, Roman Hinglish out ----
  var VPROMPT = 'Transcribe this audio exactly as spoken. The speaker mixes Hindi and English (Hinglish). Write everything in Roman letters: Hindi words the way Indians type them in chat (for example "mujhe lagta hai ki yeh achha idea hai"), English words in normal English spelling. Never use Devanagari and never translate. Add light punctuation. Output only the words spoken; if there is no speech, output nothing.';
  function vB64(buf) { var b = new Uint8Array(buf), s = '', i; for (i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  function vErr(eng, r, body) {
    var why = r.status === 401 || r.status === 403 ? 'the key was refused' : r.status === 429 ? 'the free limit was reached for now' : 'error ' + r.status;
    var e = new Error(VENG[eng].name + ': ' + why + (body ? ' (' + String(body).slice(0, 120) + ')' : '')); e.status = r.status; return e;
  }
  // (3.54) Gemini answers at once instead of thinking first: Gemini 3 and later (gemini-flash-latest is 3.5 Flash, Dec 2026)
  // take thinkingLevel "minimal"; 2.5 models take thinkingBudget (0 for Flash and Flash-Lite, 128 is the least for Pro).
  // Sending both is an error. A model that refuses the setting is asked again without it.
  function vThink(m) { return /2\.5/.test(m) ? { thinkingBudget: /pro/.test(m) ? 128 : 0 } : /(^|-)(1\.5|2\.0)(-|$)/.test(m) ? null : { thinkingLevel: 'minimal' }; }
  function vNoKey(eng) { // (#270) the engine needs a key and has none: said up front, not only after a silent walk
    return VENG[eng].key && !vKeys()[eng] ? 'No ' + VENG[eng].name + ' key yet. Add one in Settings › Voice notes, or choose Phone speech there (no key).' : '';
  }
  async function vTranscribe(eng, wav, signal) {
    var k = vKeys()[eng], o = vOpt();
    if (VENG[eng].key && !k) throw new Error('No ' + VENG[eng].name + ' key yet: add it in Settings › Voice notes.');
    var r, j;
    if (eng === 'gemini') {
      var data = vB64(await wav.arrayBuffer()), think = vThink(o.gm);
      var ask = function (tc) {
        var gc = { temperature: 0 }; if (tc) gc.thinkingConfig = tc;
        return fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(o.gm) + ':generateContent', { method: 'POST', signal: signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': k },
          body: JSON.stringify({ contents: [{ parts: [{ text: VPROMPT }, { inline_data: { mime_type: 'audio/wav', data: data } }] }], generationConfig: gc }) });
      };
      r = await ask(think);
      if (!r.ok && think && r.status === 400) { var t0 = await r.text().catch(function () { return ''; }); if (/think/i.test(t0)) r = await ask(null); else throw vErr(eng, r, t0); }
      if (!r.ok) throw vErr(eng, r, await r.text().catch(function () { return ''; }));
      j = await r.json();
      return ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(function (p) { return p.text || ''; }).join(' ');
    }
    var f = new FormData(); f.append('file', wav, 'speech.wav');
    if (eng === 'groq') {
      f.append('model', o.gq); f.append('temperature', '0'); f.append('response_format', 'json');
      f.append('language', 'hi'); // (3.54) Hindi only: no stray other languages; any Devanagari becomes Roman letters here (vRoman)
      f.append('prompt', 'Hinglish in Roman letters: Haan, mujhe lagta hai ki yeh design wala idea achha hai. Agla point.');
      r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', signal: signal, headers: { authorization: 'Bearer ' + k }, body: f });
      if (!r.ok) throw vErr(eng, r, await r.text().catch(function () { return ''; }));
      return (await r.json()).text || '';
    }
    if (eng === 'sarvam') {
      f.append('model', 'saaras:v3'); f.append('mode', 'translit'); f.append('language_code', 'unknown');
      r = await fetch('https://api.sarvam.ai/speech-to-text', { method: 'POST', signal: signal, headers: { 'api-subscription-key': k }, body: f });
      if (!r.ok) throw vErr(eng, r, await r.text().catch(function () { return ''; }));
      return (await r.json()).transcript || '';
    }
    throw new Error('Unknown engine');
  }
  function vWav(f32, rate) { // 16-bit mono WAV
    var n = f32.length, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf), i;
    function str(o, s) { for (var q = 0; q < s.length; q++) d.setUint8(o + q, s.charCodeAt(q)); }
    str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 2, true);
    for (i = 0; i < n; i++) { var s = Math.max(-1, Math.min(1, f32[i])); d.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Blob([buf], { type: 'audio/wav' });
  }

  // ---- What was said: commands and words ----
  var VCMD = {
    rec: /\b(?:naya|nayi|new)\s+recording\b/i,
    col: /\b(?:naya|nayi|new|agla|agli|next)\s+(?:column|row|kolam)\b/i,
    card: /\b(?:agla|agle|agli|next|naya|nayi|new)\s+(?:point|card)\b/i, // (not "naya note", "new idea": those are things said)
    stop: /\b(?:recording\s+(?:band|stop|khatam|khatm)(?:\s+(?:karo|kar\s*do|ho))?|stop\s+(?:the\s+)?recording)\b/i,
    cont: /\b(?:continue|resume|chalo|chaliye|shuru|aage\s+badho)\b/i,
    link: /\b(?:connect|connects|link|jod|jodo|jodna|jodiye|jod\s*do|related)\b/i
  };
  var VSTOP = ('isko ise isse is iss ye yeh yah wo woh vo wala wale wali waala waale waali point card note idea baat se ko ka ki ke to the this that with connect connects link karo kar do ' +
    'jodo jod jodna jodiye it ek and aur hai hain pe par mein me main earlier pehle pehla pichhle pichla upar about a an of ne bhi kya h one previous related wale jo tha thi the was is are please plz').split(' ');
  function vNorm(w) { return w.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/(.)\1/g, '$1'); }
  function vWords(t) { return String(t || '').split(/\s+/).map(vNorm).filter(function (w) { return w.length > 1; }); }
  function vFindCard(words) { // the earlier card these words point to: most words shared (a long word may match its start), the newest on a tie
    var keys = words.filter(function (w) { return VSTOP.indexOf(w) < 0; }); if (!keys.length || !S.canvas) return null;
    var best = null, bs = 0;
    S.canvas.voiceBoxes().forEach(function (b) {
      if (b.id === V.cardId || !b.md.trim()) return;
      var cw = vWords(b.md), sc = 0;
      keys.forEach(function (k) { if (cw.some(function (w) { return w === k || (k.length >= 4 && w.length >= 4 && (w.indexOf(k) === 0 || k.indexOf(w) === 0)); })) sc++; });
      if (sc > bs || (sc === bs && sc > 0)) { best = b; bs = sc; }
    });
    return bs ? best : null;
  }

  // ---- The walk ----
  // (3.54) No separate screen: a recording bar on the page in the app's own look (Paper or Studio, light or grey, like
  // its other floating bars), the cards appearing on the page as you speak. "Big buttons" is the same bar made large for
  // walking (Pause/Continue, New card, Finish, Pocket lock). Hidden, or away from the note, it becomes a pill at the top.
  // Phone speech is text only: it never opens the microphone itself, so the phone's own recogniser can hear.
  var V = { on: false };
  function vOnNote() { return V.on && S.view === 'note' && !!S.cur && S.cur.id === V.noteId && !!S.canvas; }
  function vBig() { if (V.big == null) { var b = vOpt().bar; V.big = b === 'big' || (b === 'auto' && /^phone/.test(devClass())); } return V.big; }
  function vEl() {
    var w = $('vbar'); if (w) return w;
    w = document.createElement('div'); w.id = 'vbar'; w.className = 'hidden'; w.setAttribute('role', 'region'); w.setAttribute('aria-label', 'Voice note');
    w.innerHTML = '<div class="vb-top"><i class="vb-dot" aria-hidden="true"></i><b class="vb-time">0:00</b><span class="vb-state">Starting…</span>' +
      '<button type="button" data-v="size" class="vb-x"></button><button type="button" data-v="hide" class="vb-x" title="Hide the bar (a pill stays at the top)">Hide</button></div>' +
      '<p class="vb-msg" aria-live="polite"></p>' +
      '<div class="vb-btns"><button type="button" data-v="pause" class="vb-main">Pause</button><button type="button" data-v="card">New card</button>' +
      '<button type="button" data-v="col" class="vb-more">New column</button><button type="button" data-v="rec" class="vb-more">New recording</button>' +
      '<button type="button" data-v="pocket">Pocket lock</button><button type="button" data-v="stop" class="vb-stop">Finish</button></div>' +
      '<p class="vb-eng"></p><p class="vb-mind" title="Tap to read all of it"></p>';
    document.body.appendChild(w);
    var pill = document.createElement('button'); pill.type = 'button'; pill.id = 'voicePill'; pill.className = 'hidden'; document.body.appendChild(pill);
    pill.onclick = function () { if (V.on && !V.closing) vShowScreen(true); };
    var pk = document.createElement('div'); pk.id = 'vPocket'; pk.className = 'hidden';
    pk.innerHTML = '<p><b>Pocket lock</b>Touches are ignored. Hold here for a second to unlock.</p>'; document.body.appendChild(pk);
    var hold = 0;
    pk.addEventListener('pointerdown', function (e) { e.preventDefault(); clearTimeout(hold); hold = setTimeout(function () { pk.classList.add('hidden'); V.touch = Date.now(); if (navigator.vibrate) navigator.vibrate(20); }, 900); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (t) { pk.addEventListener(t, function () { clearTimeout(hold); }); });
    w.addEventListener('pointerdown', function () { V.touch = Date.now(); }, true);
    w.addEventListener('click', function (e) {
      if (e.target.closest('.vb-mind')) { w.classList.toggle('mind-open'); vTick(); return; }
      var b = e.target.closest('[data-v]'); if (!b || !V.on) return;
      var a = b.dataset.v;
      if (a === 'hide') { V.hidden = true; vTick(); }
      else if (a === 'size') { V.big = !vBig(); vTick(); }
      else if (a === 'pause') { if (V.paused) vResume(); else vPause('you'); }
      else if (a === 'card') { V.forceCard = true; vSay('The next words start a new card.'); }
      else if (a === 'col') { vNewCol(); vSay('The next words start a new column.'); }
      else if (a === 'rec') vNewRecording();
      else if (a === 'pocket') $('vPocket').classList.remove('hidden');
      else if (a === 'stop') vFinish();
      else if (a === 'other') vSettings();
    });
    return w;
  }
  function vShowScreen(on) { // the pill, the notes-screen button and the Voice tool bring the bar back (opening the note if needed)
    if (!V.on) return; V.hidden = !on;
    if (on && !vOnNote()) { var n = noteById(V.noteId); if (n) openNote(n); }
    vTick();
  }
  function vSay(t, other) {
    if (V.clip) { if (t) toast(t, null, null, 6000); return; } // (3.57) Transcribe has no recording bar
    V.msg = t || ''; V.msgOther = !!other; clearTimeout(vSay.t);
    if (t && !other) vSay.t = setTimeout(function () { V.msg = ''; vTick(); }, 6000);
    vTick();
  }
  function vRecSec() { return V.recAcc + (V.paused || !V.recAt ? 0 : (Date.now() - V.recAt) / 1000); }
  function vClock(s) { s = Math.floor(s); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  function vTick() {
    if (V.clip) return tTick();
    if (!V.on || !$('vbar')) return;
    var w = vEl(), pill = $('voicePill'), here = vOnNote(), show = here && !V.hidden && !V.closing, q = function (s) { return w.querySelector(s); };
    var st = V.paused ? (V.listenUntil > Date.now() ? 'Say “continue”' : V.pauseWhy === 'lowered' ? 'Paused (phone lowered)' : V.pauseWhy === 'idle' ? 'Paused: no speech for a while' : V.pauseWhy === 'away' ? 'Paused: the screen went off' : 'Paused') : V.audioOnly ? 'Recording' : V.speaking ? 'Hearing you' : 'Listening';
    w.classList.toggle('audio-only', !!V.audioOnly); w.classList.toggle('hidden', !show); w.classList.toggle('big', vBig()); w.classList.toggle('paused', !!V.paused);
    q('.vb-time').textContent = vClock(vRecSec());
    q('.vb-state').textContent = st;
    q('[data-v=pause]').textContent = V.paused ? 'Continue' : 'Pause';
    q('[data-v=size]').textContent = vBig() ? 'Small bar' : 'Big buttons';
    q('.vb-eng').textContent = V.audioOnly ? 'Audio only: no engine is used and no words are written.' : vUseLine(V.eng) + (V.pending ? ' · writing ' + V.pending + '…' : '');
    var mt = V.audioOnly ? 'The recording goes to your Drive (Attachments). Transcribe, in Talk, can write it later.' : vMind(V.eng) + (V.noAudio ? ' This voice note keeps only the text.' : vOpt().keep ? ' The recording goes to your Drive.' : ' The recording is not kept.'), mi = q('.vb-mind'); if (mi.textContent !== mt) mi.textContent = mt;
    var nk = V.audioOnly ? '' : vNoKey(V.eng); // (#270) stays up for as long as nothing can be written
    var msg = q('.vb-msg'), mh = nk ? esc(nk) + ' <button type="button" data-v="other" class="vb-x">Choose another engine</button>' : V.interim ? '<i>“' + esc(V.interim) + '”</i>' : V.msg ? esc(V.msg) + (V.msgOther ? ' <button type="button" data-v="other" class="vb-x">Choose another engine</button>' : '') : ''; // words being heard first
    if (msg.dataset.h !== mh) { msg.innerHTML = mh; msg.dataset.h = mh; }
    msg.classList.toggle('hidden', !mh); msg.classList.toggle('int', !!V.interim);
    pill.classList.toggle('hidden', show);
    pill.classList.toggle('paused', !!V.paused); pill.classList.toggle('closing', !!V.closing);
    pill.innerHTML = '<i class="vb-dot" aria-hidden="true"></i>' + esc(V.closing ? 'Finishing the voice note: writing the last words…' : vClock(vRecSec()) + (V.paused ? ' Voice note paused' : ' Recording') + ' · tap to open');
    if (!show) { $('vPocket').classList.add('hidden'); vPillAt(pill); }
    var root = document.documentElement, h = show ? w.offsetHeight + 12 : 0;
    if (root.classList.contains('vbar-on') !== show || V.barH !== h) { V.barH = h; root.classList.toggle('vbar-on', show); root.style.setProperty('--vbar-h', h + 'px'); if ((PREF.tl || 'rail') === 'ws') wsFitSoon(); }
    // The quick choices, slider, menu button (bottom left) and zoom, Scroll/Free, Map (bottom right) stand above the bar
    // only when it reaches them (a phone, an upright tablet); on a wide screen they stay where they are.
    var br = show ? w.getBoundingClientRect() : null, lift = !!br && (br.left < 190 || innerWidth - br.right < 350);
    if (root.classList.contains('vbar-lift') !== lift) root.classList.toggle('vbar-lift', lift);
    if (here && V.later.length) { var l = V.later; V.later = []; l.forEach(function (x) { vApply(x[0], x[1], x[2]); }); } // words that came while the note wasn't open
  }
  function vPillAt(pill) { // (3.77, #278) just below the tab strip, at the left: the top bar's own buttons stay free. Clear of the workspace row and of a rail on the left
    var note = S.view === 'note', W = innerWidth, x = 8, t = 8, right = W - 8, sh = function (e) { if (!e || e.closest('.hidden')) return null; var r = e.getBoundingClientRect(); return r.width && r.height ? r : null; };
    var bar = sh(document.querySelector(note ? '#topChrome .bar' : '#listView .bar')), tb = note && $('tabBar'), tr = sh(tb), mini = !!tr && tb.classList.contains('mini');
    if (bar) t = Math.max(t, bar.bottom + 4); var sr = !note && sh($('q')); if (sr) t = Math.max(t, sr.bottom + 10); // the notes list: under the search box
    if (tr && !mini) t = Math.max(t, tr.bottom + 6);
    if (note) {
      var ws = sh(document.querySelector('#tools .tl-wstop')); if (lies(ws) && ws.top < t + 36 && ws.bottom > t) t = ws.bottom + 8;
      ['#tools .tool-row', '#tools .tl-wscol', '#tools .tl-wstop'].forEach(function (q) { var r = sh(document.querySelector(q)); if (lies(r)) { if (r.top < t + 36 && r.bottom > t) t = r.bottom + 8; return; } if (r && r.left < W / 2 && r.width < W / 3 && r.top < t + 40 && r.bottom > t) x = Math.max(x, r.right + 8); });
      if (mini && tr.top < t + 36 && tr.bottom > t) right = tr.left - 6;
    }
    pill.style.maxWidth = Math.max(90, right - x) + 'px';
    if (pill.scrollWidth > right - x + 1 || pill.offsetWidth > right - x) { var s = pill.lastChild; s.textContent = s.textContent.replace(' Recording', '').replace(' Voice note', '').replace(' · tap to open', ' · open'); } // no room beside the tabs pill
    pill.style.left = Math.round(x) + 'px'; pill.style.top = Math.round(t) + 'px';
  }
  function vLive() { if (V.clip) return; try { if (V.on) localStorage.setItem(VLIVE, JSON.stringify({ t: Date.now(), note: V.noteId, cards: V.count })); else localStorage.removeItem(VLIVE); } catch (e) {} }

  // (3.57) The Voice tool's choices are in its own card beside it, like Text and Colours: Add to a card (tap a card; the
  // recording goes on in it), Tap a spot (a new card where you tap) and ? (how it works). A card picked or being typed in
  // when Voice is tapped gets the recording at once. A new note in the main folder is + › Voice note on the notes screen.
  function voiceTool() {
    if (T.on) { toast('Transcribing a clip: wait for it to finish (or stop it with Transcribe).'); return; }
    if (V.on) return vShowScreen(true);
    if (!S.canvas) return voiceStart('new');
    if (S.cardAct === 'voice') return showOpts(false);
    var pk = S.vPick && Date.now() - S.vPick.t < 1500 ? S.vPick.b : S.canvas.voicePicked && S.canvas.voicePicked(); S.vPick = null;
    if (pk) { showOpts(false); voiceStart('card', { id: pk.id }); return; }
    actCard('voice', ['Voice', voiceCardHtml()]);
  }
  // The card being typed in is read when the finger touches Voice (the tap itself may take the caret away).
  document.addEventListener('pointerdown', function (e) { if (S.canvas && e.target.closest && e.target.closest('[data-act=voice]') && S.canvas.voicePicked) S.vPick = { t: Date.now(), b: S.canvas.voicePicked() }; }, true);
  function voiceCardHtml() {
    var o = vOpt(), G = function (x) { return '<div class="grp">' + x + '</div>'; };
    return G(chip('Add to a card', 'data-vq="card" title="Tap a card: the recording goes on in it"', false) + chip('Tap a spot', 'data-vq="tap" title="A new card where you tap"', false) +
        chip('Audio only', 'data-vq="audio" title="Record with no words written: the clip goes on the page where you tap, and Transcribe can write it later"', false) +
        chip('?', 'data-vq="info" title="How voice notes work" aria-label="How voice notes work"', false)) +
      G(HINT('Add to a card: tap the card, then talk.<br>Tap a spot: a new card where you tap.<br>A card picked first: Voice records into it at once.<br>Audio only: a recording with no words; its clip goes where you tap.')) +
      '<div class="olabel">Engine</div>' + G(HINT(esc(vUseLine(o.eng)) + (o.eng === 'chrome' ? '<br>Way: ' + esc(VWAYS[vWay()]) : ''))) +
      (vNoKey(o.eng) ? G('<p class="err" style="margin:0">' + esc(vNoKey(o.eng)) + '</p>') : '') +
      G(chip('Settings › Voice notes', 'data-vq="set"', false));
  }
  function voiceSub(w) {
    if (w === 'info') return voiceInfo();
    if (w === 'set') { showOpts(false); return vSettings(); }
    showOpts(false);
    if (w === 'audio') return vTapSpot('clip', function (w2, spot) { voiceStart('spot', spot, true); }); // (3.62, #225) Audio only
    vTapSpot(w === 'card' ? 'card' : 'spot');
  }
  function voiceInfo() {
    var o = vOpt(), ph = o.eng === 'chrome';
    openSheet('<h2>Voice notes</h2><p style="margin:0 0 4px">' + esc(vUseLine(o.eng)) + '</p><p class="vmind" style="margin:0 0 8px">' + esc(vMind(o.eng)) + '</p>' +
      (VENG[o.eng].key && !vKeys()[o.eng] ? '<p class="err">No ' + esc(VENG[o.eng].name) + ' key yet. Add one in Settings › Voice notes, or choose Phone speech there (no key).</p>' : '') +
      '<p><b>Add to a card</b>: tap a card and talk; the words go on at its end (typing into it still works). <b>Tap a spot</b> starts a new card where you tap. With a card picked (or being typed in), tapping Voice records into it straight away.</p>' +
      '<p>One recording writes into one card. While talking: “agla point” or New card starts the next card, “naya column” a new column, “new recording” a new recording, “connect to …” joins this card to an earlier one, “recording band karo” finishes. Lowering the phone pauses; raise it and say “continue”.</p>' +
      '<p>▶ on a card plays its part of the recording, with pause and a slider to go back and forth' + (ph ? '. With Phone speech the app tries three ways to keep the recording (Settings › Voice notes shows the one in use); if none works on this phone, only the words are kept.' : '.') + '</p>' +
      '<p><b>Audio only</b> records with no words written: tap where the clip should go; Finish puts it on the page (and in Drive › Attachments). It does not need a speech engine, and <b>Transcribe</b> can write it later.</p>' +
      '<p>A sound clip already on the page (added with Add › Files) can be written as cards with <b>Transcribe</b>, in Talk.</p>' +
      '<p class="vmind">The engine and the rest are in Settings › Voice notes.</p>' +
      '<div class="row"><button type="button" data-act="close">Close</button></div>', function () {});
  }
  function vTapSpot(mode, done) { // mode 'card': tap a card to add to it; 'spot': a new card where you tap. done(where, spot) instead of starting a recording (Transcribe)
    var old = $('vTap'); if (old) old.remove();
    var ov = document.createElement('div'); ov.id = 'vTap';
    ov.innerHTML = '<p>' + (mode === 'card' ? 'Tap the card to add to' : mode === 'clip' ? 'Tap where the sound clip should go' : 'Tap where the new card should go') + ' <button type="button" data-vtx>Cancel</button></p>'; document.body.appendChild(ov);
    var go = done || voiceStart;
    ov.addEventListener('pointerdown', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (e.target.closest('[data-vtx]')) { ov.remove(); return; }
      var p = S.canvas ? S.canvas.pagePoint(e.clientX, e.clientY) : [40, 80];
      if (mode === 'card') {
        var c = S.canvas && S.canvas.voiceAt(p[0], p[1]);
        if (!c) { var t = ov.querySelector('p'); t.firstChild.textContent = 'That isn’t a card: tap a card (or Cancel) '; return; }
        ov.remove(); go('card', { id: c.id }); return;
      }
      ov.remove(); go('spot', { x: p[0], y: p[1] });
    });
  }
  // ---- (3.57) Transcribe: a sound clip on the page (brought in with Add › Files) written as cards ----
  // Gemini, Groq or Sarvam: the clip is cut at its pauses (like a walk) and each piece sent in order; the words go
  // through the same steps as a walk ("agla point" starts a card, "naya column" a column, "connect to …" joins), and
  // each card plays its part of the clip (▶; the existing `au` field, pointing at the clip). Phone speech listens only
  // live: the clip is played into it at normal speed, if this phone lets it listen to something other than the mic.
  var T = { on: false };
  function tEng() { var o = PREF.voice || {}; return VENG[o.teng] ? o.teng : (vOpt().eng === 'chrome' ? 'gemini' : vOpt().eng); }
  function transcribeTool() {
    if (T.on) { toast('Transcribing “' + T.ttl + '”…', 'Stop', tStop, 8000); return; }
    if (S.cardAct === 'transcribe') return showOpts(false);
    if (!S.canvas) return;
    actCard('transcribe', ['Transcribe', transcribeCardHtml()]);
    if (shOn() && !S.canvas.ink().clips().length) toast('No sound clip on this page yet. Add one with Add › Files from the device (in Board), then come back.', null, null, 5000); // (3.79) the card said it
  }
  function transcribeCardHtml() {
    var G = function (x) { return '<div class="grp">' + x + '</div>'; }, clips = S.canvas ? S.canvas.ink().clips() : [], e = tEng(), into = (PREF.voice || {}).tinto || 'new';
    var h = '<div class="olabel">Clip</div>';
    h += clips.length ? G(clips.map(function (c) { return chip('♪ ' + esc(c.ttl), 'data-tq="clip" data-id="' + esc(c.id) + '" title="Write this clip as cards"', c.sel); }).join('')) + G(HINT('Tap a clip to start' + (clips.some(function (c) { return c.sel; }) ? ' (the one picked on the page is first).' : '.')))
      : G(HINT('No sound clip on this page yet. Add one with Add › Files from the device (in Board), then come back.'));
    h += '<div class="olabel">Write it into</div>' + G(chip('New cards beside the clip', 'data-tq="into" data-v="new"', into === 'new') + chip('A card I tap', 'data-tq="into" data-v="card" title="Add to a card: tap it after choosing the clip"', into === 'card'));
    h += '<div class="olabel">With</div>' + G(['gemini', 'groq', 'sarvam', 'chrome'].map(function (k) { return chip(VENG[k].name, 'data-tq="eng" data-v="' + k + '"', e === k); }).join(''));
    h += G(HINT(e === 'chrome' ? 'Phone speech only listens live: the clip is played into it at normal speed, so it takes as long as the clip. Some phones don’t allow it; then choose another.' : VENG[e].key && !vKeys()[e] ? 'No ' + esc(VENG[e].name) + ' key yet: add one in Settings › Voice notes.' : esc(vUseLine(e))));
    return h;
  }
  function transcribeSub(b) {
    var w = b.dataset.tq;
    if (w === 'into' || w === 'eng') { vSetOpt(w === 'into' ? 'tinto' : 'teng', b.dataset.v); actCard('transcribe', ['Transcribe', transcribeCardHtml()]); return; }
    if (w !== 'clip') return;
    var c = S.canvas.ink().clips().filter(function (x) { return x.id === b.dataset.id; })[0]; if (c) tClip(c);
  }
  function tClip(c) { // this clip as cards
    if (V.on) { toast('Finish the voice note first.'); return; }
    var e = tEng(); if (VENG[e].key && !vKeys()[e]) { toast('No ' + VENG[e].name + ' key yet: add one in Settings › Voice notes.', null, null, 6000); return; }
    showOpts(false);
    if (((PREF.voice || {}).tinto || 'new') === 'card') vTapSpot('card', function (w2, spot) { tStart(c, e, spot.id); });
    else tStart(c, e, null);
  }
  function tTick() { if (T.on && T.total) { var d = T.done || 0; $('toastText').textContent = 'Transcribing “' + T.ttl + '”: ' + (T.live ? vClock(T.live) + ' / ' + vClock(T.secs) : d + ' of ' + T.total + ' pieces') + '…'; } }
  function tStop() { if (!T.on) return; T.stop = true; if (T.audio) { try { T.audio.pause(); } catch (e) {} } if (V.rec) { try { V.rec.abort(); } catch (e) {} } toast('Stopping: the words written so far stay.'); }
  async function tStart(c, eng, cardId) {
    if (!S.canvas || !S.cur) return;
    T = { on: true, ttl: c.ttl, total: 0, done: 0 }; actLit();
    toast('Getting “' + c.ttl + '”…', 'Stop', tStop, 600000);
    var url = await attachmentUrl(refName(c.src)).catch(function () { return null; });
    if (!url) { T = { on: false }; actLit(); toast('Couldn’t find that clip in Drive (it may still be on its way: try again in a moment).', null, null, 6000); return; }
    V = { on: true, clip: c.src, eng: eng, noteId: S.cur.id, noAudio: true, paused: false, recAcc: 0, recAt: 0, lines: [], cardText: '', count: 0, recIds: [], parts: {}, q: Promise.resolve(), pending: 0, inFlight: 0, waiting: [],
      later: [], msg: '', hidden: true, big: false, barH: 0, pageTouch: Date.now(), col: 0, colIds: [] };
    var pick = cardId && S.canvas.voiceBoxes().filter(function (b) { return b.id === cardId; })[0];
    if (pick) { V.origin = { x: pick.x, y: pick.y }; V.colStart = pick.y; V.colIds = [pick.id]; V.cardId = pick.id; V.cardText = pick.md; }
    else { V.origin = { x: Math.max(0, Math.round(c.x + c.w + 40)), y: Math.max(0, Math.round(c.y)) }; V.colStart = V.origin.y; }
    var me = V, ok = true;
    try { if (eng === 'chrome') ok = await tLive(url, me); else await tPieces(url, me); }
    catch (e) { ok = false; toast('The clip couldn’t be read: ' + (e.message || e), null, null, 8000); }
    await me.q; while (me.pending) { await me.q; await new Promise(function (r) { setTimeout(r, 50); }); }
    if (V === me) V = { on: false };
    T = { on: false }; actLit();
    if (S.cur && S.cur.id === me.noteId) saveNow();
    if (ok !== false) toast(pick && me.count <= 1 ? 'Transcribed into the card; ▶ plays its parts in order.' : me.count ? 'Transcribed: ' + me.count + (me.count === 1 ? ' card' : ' cards') + '; ▶ on each plays its part of the clip.' : 'No words were found in this clip.', null, null, 6000);
  }
  async function tPieces(url, me) { // the clip at 16 kHz, cut at pauses (1.4 s of quiet, 25 s at most), each piece sent in order
    var buf = await (await fetch(url)).arrayBuffer(), ac = new OfflineAudioContext(1, 1, 16000), ab = await ac.decodeAudioData(buf);
    var n = ab.length, x = new Float32Array(n), ch, i, k;
    for (ch = 0; ch < ab.numberOfChannels; ch++) { var d = ab.getChannelData(ch); for (i = 0; i < n; i++) x[i] += d[i] / ab.numberOfChannels; }
    T.secs = n / 16000;
    var fr = 1600, nf = 0.006, segs = [], start = -1, quiet = 0, loud = 0;
    for (k = 0; k + fr <= n; k += fr) {
      var sum = 0; for (i = k; i < k + fr; i++) sum += x[i] * x[i];
      var rms = Math.sqrt(sum / fr), thr = Math.max(0.012, nf * 3);
      if (rms > thr) { loud++; quiet = 0; } else { quiet++; loud = 0; if (start < 0) nf = nf * 0.95 + rms * 0.05; }
      if (start < 0) { if (loud >= 2) start = Math.max(0, k - 4 * fr); continue; }
      if (quiet >= 14 || k + fr - start >= 25 * 16000) { segs.push([start, k + fr - (quiet >= 14 ? 10 * fr : 0)]); start = -1; quiet = 0; loud = 0; }
    }
    if (start >= 0) segs.push([start, n]);
    T.total = segs.length; tTick();
    segs.forEach(function (sg) {
      var f32 = x.subarray(sg[0], sg[1]);
      if (f32.length < 0.4 * 16000) { T.total--; return; }
      var p = { wav: vWav(f32, 16000), secs: f32.length / 16000, s: sg[0] / 16000, e: sg[1] / 16000, at: Date.now() + sg[0] / 16 };
      vPiece(p); me.q = me.q.then(function () { T.done++; tTick(); });
    });
  }
  function tLive(url, me) { // Phone speech: the clip played into the recogniser at normal speed (only where the phone allows a track that isn't the mic)
    return new Promise(function (res) {
      var R = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!R) { toast('Phone speech isn’t available in this browser: choose Gemini, Groq or Sarvam.', null, null, 8000); return res(false); }
      var a = T.audio = new Audio(url), ctx, tr, heard = false, ended = false;
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); var src = ctx.createMediaElementSource(a), dst = ctx.createMediaStreamDestination(); src.connect(dst); tr = dst.stream.getAudioTracks()[0]; } catch (e) { tr = null; }
      function no(why) { try { a.pause(); } catch (e) {} try { ctx && ctx.close(); } catch (e) {} toast('Phone speech can’t listen to a clip on this phone (' + why + '). Choose Gemini, Groq or Sarvam in the Transcribe card.', null, null, 10000); res(false); }
      if (!tr) return no('no sound track');
      function done() { if (ended) return; ended = true; try { ctx.close(); } catch (e) {} res(true); }
      function listen() {
        if (ended || T.stop) return done();
        var r = new R(); r.lang = vOpt().lang; r.continuous = true; r.interimResults = false; var t0 = a.currentTime;
        r.onresult = function (e) {
          for (var i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) {
            heard = true; var tx = vRoman(e.results[i][0].transcript), en = a.currentTime;
            if (tx.trim()) { vUseAdd('chrome', Math.max(1, en - t0)); vApply(tx, { s: Math.max(0, t0 - 0.3), e: en, at: Date.now() }); me.count = V.count; }
            t0 = en;
          }
        };
        r.onerror = function (e) { r.err = e.error; };
        r.onend = function () { V.rec = null; if (a.ended || T.stop) return done(); if (!heard && a.currentTime > 12) return no('it heard nothing from the clip'); setTimeout(listen, 100); };
        try { r.start(tr); V.rec = r; } catch (e) { return no('it only listens to the microphone'); }
      }
      a.addEventListener('timeupdate', function () { T.live = a.currentTime; T.secs = a.duration || 0; T.total = 1; tTick(); });
      a.addEventListener('ended', function () { setTimeout(function () { if (V.rec) { try { V.rec.stop(); } catch (e) {} } else done(); }, 1500); });
      ctx.resume(); a.play().then(listen, function () { no('the clip wouldn’t play'); });
    });
  }
  function vOrigin(where, spot) {
    if (where === 'spot' && spot) return { x: Math.max(0, spot.x), y: Math.max(0, spot.y) };
    if (/^ab:/.test(where)) { var a = S.canvas.artboardList().filter(function (x) { return 'ab:' + x.id === where; })[0]; if (a) return { x: a.x + 24, y: a.y + 40 }; }
    var sp = S.canvas.voiceSpace();
    return sp ? { x: Math.round(sp.r + 120), y: Math.max(0, Math.round(sp.y)) } : { x: 40, y: 90 };
  }
  async function voiceStart(where, spot, audioOnly) {
    if (window.QNUsage) QNUsage.act('voice:start:' + (audioOnly ? 'audio' : vOpt().eng));
    var o = vOpt(), phone = !audioOnly && o.eng === 'chrome', stream = null, ctx = null; // (3.62, #225) audioOnly: the microphone and the recorder only, no speech engine, no cards
    if (phone && !(window.SpeechRecognition || window.webkitSpeechRecognition)) { toast('Phone speech isn’t available in this browser: choose another engine in Settings › Voice notes.', null, null, 6000); return; }
    // (3.57) Phone speech keeps the recording in one of three ways, tried in this order with a real check (vWayCheck):
    // plain: the recogniser opens the microphone itself while the app records from its own stream with no echo
    //   cancellation or noise suppression (Android lets the speech service share the mic only with an app that is not
    //   using a call-type source, which echo cancellation may ask for); shared: one stream given to both (start(track));
    //   words: no recording (always works). The way that worked is remembered on this device; Settings can fix one.
    var way = phone ? (o.keep && window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? vWay() : 'words') : '';
    if (phone && way !== 'words') {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: VRAW }); }
      catch (e) { stream = null; way = 'words'; } // not allowed here: Phone speech asks for the microphone itself, words only
      if (stream) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); } catch (e) { ctx = null; } }
    }
    var share = way === 'plain' || way === 'shared';
    if (!phone) { // (3.54, #7) the other engines open the microphone and split the talk at pauses
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('This browser can’t record sound.'); return; }
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
      catch (e) { toast('The microphone wasn’t allowed. Allow it for this app in the browser’s site settings.', null, null, 6000); return; }
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume(); } catch (e) {}
    }
    V = { on: true, eng: o.eng, audioOnly: !!audioOnly, stream: stream, ctx: ctx, noAudio: phone && !share, share: share, way: way, wayAt: Date.now(), paused: false, recAcc: 0, recAt: Date.now(), lines: [], cardText: '', count: 0, recIds: [], q: Promise.resolve(), pending: 0, inFlight: 0, waiting: [],
      lastSpeech: Date.now(), lastSeg: 0, touch: Date.now(), pageTouch: 0, startedAt: Date.now(), buzzAt: Date.now(), later: [], msg: '', hidden: false };
    if (where === 'new' || !S.canvas) {
      var d = new Date(), d0 = newDraft('Walk · ' + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }), '');
      d0.folderId = rootId(); d0.labels = [];
      PREF.voiceNew = (PREF.voiceNew || []).filter(function (x) { return x !== d0.id; }).concat(d0.id); savePref();
      V.noteId = d0.id; V.newNote = true; openNote(d0, true);
      await new Promise(function (res) { setTimeout(res, 450); });
      var ae = document.activeElement; if (ae && ae.blur && ae !== document.body) ae.blur(); showFmt(false); // no keyboard popping up on a walk
      where = 'empty';
    }
    if (!S.canvas || !S.cur) { vStopAll(); toast('Couldn’t open a page for the voice note.'); return; }
    V.noteId = S.cur.id;
    var pick = where === 'card' && spot && S.canvas.voiceBoxes().filter(function (b) { return b.id === spot.id; })[0];
    if (audioOnly) { V.clipAt = vOrigin(where, spot); V.col = 0; V.colIds = []; } // the clip goes where it was tapped, at Finish
    else if (pick) { // (3.56, #218) a card tapped with Voice: the words are added to it; New card starts the next one below it
      V.origin = { x: pick.x, y: pick.y }; V.col = 0; V.colStart = pick.y; V.colIds = [pick.id];
      V.cardId = pick.id; V.cardText = pick.md;
    } else {
      V.origin = vOrigin(where, spot); V.col = 0; V.colStart = V.origin.y; V.colIds = []; // (3.54, #2) no player above the column any more
      // (3.54, #8) The note is kept from the first moment: a "Listening…" card, filled by the first words (or taken away at the end).
      var hold = S.canvas.voiceCard(vColX(), V.colStart, 'Listening…', {});
      V.hold = hold.id; V.colIds.push(hold.id); saveNow();
    }
    vEl(); vTick(); vWake(true); if (!audioOnly) vMotion(true); vLive(); updatePenQuick(); // (Audio only: lowering the phone doesn't pause it, since no word can say "continue")
    vRecorder();
    if (phone) { if (share) vLevel(); vSpeech(); } else if (!audioOnly) vListen();
    V.timer = setInterval(vEvery, 500);
    if (!audioOnly) S.canvas.voiceShow(V.hold || V.cardId, vBig() ? V.barH / 2 : 0);
    if (audioOnly) vSay('Audio only: recording, no words are written. Finish puts the clip on the page.'); else
    vSay(phone ? 'Talk: words show as you speak' + (share ? '; the recording is kept for ▶ (' + VWAYS[way].toLowerCase() + ').' : ' (words only, no recording).') : 'Talk: each pause writes what you said.');
  }
  // A finger on the page: the page stays where you put it for a while (otherwise each new card is brought into view)
  document.addEventListener('pointerdown', function (e) { if (V.on && e.target.closest && e.target.closest('#canvasWrap')) V.pageTouch = Date.now(); }, true);
  function vRecorder() { // the whole recording, light: Opus at about 16 kbps
    V.chunks = []; V.recIds = []; V.parts = {}; V.recAcc = 0; V.recAt = Date.now(); V.recStarted = new Date();
    if ((!vOpt().keep && !V.audioOnly) || V.noAudio || !V.stream || !window.MediaRecorder) { V.mr = null; return; }
    var types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'], t = types.filter(function (x) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(x); })[0];
    try {
      V.mr = new MediaRecorder(V.stream, t ? { mimeType: t, audioBitsPerSecond: 16000 } : { audioBitsPerSecond: 16000 });
      V.mr.ondataavailable = function (e) { if (e.data && e.data.size) V.chunks.push(e.data); };
      V.mr.start(10000);
    } catch (e) { V.mr = null; }
  }
  function vEndRecording() { // the recording so far goes to Drive and its cards learn the file name (▶ on each card plays its part)
    var mr = V.mr, ids = V.recIds.slice(), secs = vRecSec(), noteId = V.noteId, me = V;
    V.mr = null;
    if (!mr) return Promise.resolve();
    return new Promise(function (res) {
      var chunks = V.chunks;
      mr.onstop = async function () {
        try {
          var type = (mr.mimeType || 'audio/webm').split(';')[0], blob = new Blob(chunks, { type: type });
          me.lastRec = { size: blob.size, secs: secs, type: type }; // (3.54, #6) what was saved, to check its length
          if (blob.size < 2000 || (!ids.length && !me.audioOnly)) return res();
          var name = await saveMedia(blob, /mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm'), src = 'Attachments/' + encodeURIComponent(name);
          me.lastRec.src = src; recAdd(name); // (3.71) a recording made here, for Delete recordings after
          if (me.audioOnly) { // (3.62, #225) the clip goes on the page, where it was tapped (the note is opened first if it was left)
            if (!(S.canvas && S.cur && S.cur.id === noteId)) { var an = noteById(noteId); if (an) { openNote(an); await new Promise(function (r) { setTimeout(r, 450); }); } }
            if (S.canvas && S.cur && S.cur.id === noteId) { var d0 = new Date(); S.canvas.placeMediaAt({ src: src, mk: 'audio', ttl: 'Audio · ' + d0.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ', ' + d0.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }, me.clipAt.x, me.clipAt.y, 360, 96); me.placed = true; }
            return res();
          }
          if (S.canvas && S.cur && S.cur.id === noteId) S.canvas.voiceAudio(ids, src);
          else { // the note was closed meanwhile: its cards learn the name in the saved note
            var n = noteById(noteId);
            if (n) { (n.boxes || []).forEach(function (b) { if (ids.indexOf(b.id) > -1 && b.au) [b.au].concat(b.au2 || []).forEach(function (q) { if (!q.f) q.f = src; }); }); touchNote(n); }
          }
        } catch (e) { toast('The recording couldn’t be saved; the cards are kept.'); }
        res();
      };
      try { if (mr.state === 'paused') mr.resume(); if (mr.state === 'recording') mr.requestData(); mr.stop(); } catch (e) { res(); }
    });
  }
  function vNewRecording() {
    var done = vEndRecording();
    vNewCol();
    done.then(function () { if (V.on && !V.closing) { vRecorder(); if (V.paused) { V.recAt = 0; try { V.mr && V.mr.pause(); } catch (e) {} } } });
    vSay('A new recording: it starts a new column.');
  }

  // Splitting the talk at pauses (every engine except Phone speech): the microphone's level decides when speech starts
  // and ends. (3.54, #4) Gemini: a piece ends after about 0.9 s of quiet; Groq and Sarvam (Whisper-like): after about
  // 1.4 s, so each piece is a longer stretch with more context; all at 25 s at most.
  function vListen() {
    if (!V.ctx) { vSay('This browser can’t listen for pauses.'); return; }
    var src = V.ctx.createMediaStreamSource(V.stream), proc = V.ctx.createScriptProcessor(4096, 1, 1), sr = V.ctx.sampleRate, step = sr / 16000;
    var nf = 0.006, loud = 0, quiet = 0, pre = [], seg = null, segAt = 0, gapS = V.eng === 'gemini' ? 0.9 : 1.4, dt0 = 4096 / sr;
    V.proc = proc; V.src = src;
    function send(parts, quietS, listen) { // a finished piece of speech to the engine
      var len = parts.length * dt0, spoke = len - quietS;
      if (spoke < 0.4) return;
      var total = 0; parts.forEach(function (p) { total += p.length; });
      var f32 = new Float32Array(total), off = 0; parts.forEach(function (p) { f32.set(p, off); off += p.length; });
      vPiece({ wav: vWav(f32, 16000), secs: total / 16000, s: segAt, e: vRecSec(), at: Date.now(), listen: listen });
    }
    V.cut = function () { if (seg) { var parts = seg; seg = null; V.speaking = false; send(parts, quiet * dt0, false); } }; // (3.54, #6) Finish: the piece being spoken is sent too
    proc.onaudioprocess = function (e) {
      if (V.closing) return;
      var x = e.inputBuffer.getChannelData(0), n = x.length, i, sum = 0;
      for (i = 0; i < n; i++) sum += x[i] * x[i];
      var rms = Math.sqrt(sum / n), dt = n / sr;
      var out = new Float32Array(Math.floor(n / step)); for (i = 0; i < out.length; i++) out[i] = x[Math.floor(i * step)];
      var listening = !V.paused || V.listenUntil > Date.now();
      if (!listening) { seg = null; pre = []; V.speaking = false; return; }
      var thr = Math.max(0.012, nf * 3);
      if (rms > thr) { loud++; quiet = 0; } else { quiet++; loud = 0; if (!seg) nf = nf * 0.98 + rms * 0.02; }
      if (!seg) {
        pre.push(out); if (pre.length > 4) pre.shift();
        if (loud >= 2) { seg = pre.slice(); pre = []; segAt = Math.max(0, vRecSec() - (seg.length * dt)); V.speaking = true; V.lastSpeech = Date.now(); }
        return;
      }
      seg.push(out); if (rms > thr) V.lastSpeech = Date.now();
      if (quiet * dt >= gapS || seg.length * dt >= 25) { var parts = seg; seg = null; V.speaking = false; send(parts, quiet * dt, V.paused); }
    };
    src.connect(proc); proc.connect(V.ctx.destination);
  }
  // Phone speech (Chrome's own; on Android it is Google's servers): words as you speak. (3.54, #7) Text only; Android
  // has no continuous mode, so it is started again after each phrase, up to a limit when it keeps failing; when it
  // can't listen it says why in plain words and offers another engine.
  var VSPEECH_WHY = {
    'audio-capture': 'Phone speech can’t use the microphone: another app (or a call) may be using it.',
    'network': 'Phone speech needs the internet: Google’s servers do the listening, and they couldn’t be reached.',
    'not-allowed': 'Phone speech wasn’t allowed: allow the microphone for this app in the browser’s site settings.',
    'service-not-allowed': 'Phone speech is turned off on this phone (Google’s speech service isn’t allowed or isn’t installed).',
    'language-not-supported': 'Phone speech doesn’t offer this language on this phone: try the other one in Settings › Voice notes.'
  };
  function vSpeech() {
    if (V.closing) return;
    var R = window.SpeechRecognition || window.webkitSpeechRecognition, r = new R(), android = /Android/i.test(navigator.userAgent);
    r.lang = vOpt().lang; r.continuous = !android; r.interimResults = true; r.maxAlternatives = 1;
    var t0 = 0, got = false, began = Date.now();
    r.onresult = function (e) {
      var fin = '', intr = '';
      for (var i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) fin += e.results[i][0].transcript + ' '; else intr += e.results[i][0].transcript; }
      if (!t0) t0 = vRecSec();
      got = true; V.sFails = 0; V.wordsAt = Date.now(); V.talkMs = 0;
      V.interim = vRoman(intr); V.lastSpeech = Date.now(); V.speaking = !!intr;
      if (fin.trim()) { vWayOk(); V.finals = (V.finals || 0) + 1; var s = t0, en = vRecSec(); t0 = 0; V.interim = ''; vUseAdd('chrome', Math.max(1, en - s)); vApply(vRoman(fin), { s: s, e: en, at: Date.now(), listen: V.paused && V.listenUntil > Date.now() }); }
      vTick();
    };
    r.onerror = function (e) {
      r.err = e.error;
      if (V.share && (e.error === 'audio-capture' || e.error === 'not-allowed' && V.stream)) { r.unshare = e.error; return; } // the next way is tried (onend)
      if (e.error === 'no-speech') V.noSp = (V.noSp || 0) + 1; // (3.57) counted for the check: the app's mic heard speech, Phone speech heard none
      if (VSPEECH_WHY[e.error]) { V.sStop = true; vSay(VSPEECH_WHY[e.error], true); } // it won't work by trying again
    };
    r.onend = function () {
      V.rec = null; V.interim = ''; if (V.closing) { if (V.sDone) V.sDone(); return; }
      if (r.unshare) { vNextWay(r.unshare === 'audio-capture' ? 'the microphone was busy' : r.unshare); return; }
      if (V.share && !got && !V.heard && r.err !== 'aborted' && Date.now() - began < 1500 && (V.sFails || 0) >= 2) { vNextWay('it kept stopping'); return; } // a phone that takes the track but can't listen through it
      if (got) V.heard = true;
      if (!got && r.err !== 'no-speech' && r.err !== 'aborted' && Date.now() - began < 1500) V.sFails = (V.sFails || 0) + 1; // it stopped at once, without hearing anything
      if (V.sFails >= 6 && !V.sStop) { V.sStop = true; vSay('Phone speech keeps stopping by itself, so it has been stopped. Try again later, or use another engine.', true); }
      if (V.sStop || !V.on) { vTick(); return; }
      if (!V.paused || V.listenUntil > Date.now()) setTimeout(function () { if (V.on && !V.rec && !V.closing && (!V.paused || V.listenUntil > Date.now())) vSpeech(); }, android ? 120 : 250);
    };
    r.onspeechstart = function () { if (!t0) t0 = Math.max(0, vRecSec() - 0.4); };
    var tr = V.way === 'shared' && V.stream && V.stream.getAudioTracks()[0];
    if (V.share && V.stream && V.stream.getAudioTracks()[0] && V.stream.getAudioTracks()[0].readyState !== 'live') { vNextWay('the microphone stopped'); return; }
    try { if (tr) r.start(tr); else r.start(); V.rec = r; }
    catch (e) { V.rec = null; if (tr) { vNextWay('this phone refused it'); return; } V.sFails = (V.sFails || 0) + 1; }
  }
  // (3.57) Phone speech's three ways (see voiceStart). The check: the app reads the level of its own microphone stream;
  // when it hears speech for a while but Phone speech writes nothing for a few seconds ("no-speech" counted too), the
  // next way is tried and the bar says so. Words arriving while the app's own stream stays silent (the recording would be
  // empty) moves on too. The way that wrote words is remembered on this device (PREF.vWayOk) and tried first next time.
  var VWAYS = { plain: 'Plain mic alongside', shared: 'One shared stream', words: 'Words only' }, VWAY_ORDER = ['plain', 'shared', 'words'];
  var VRAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  function vWay0() { return VWAYS[PREF.vWayOk] ? PREF.vWayOk : 'plain'; } // the one this phone starts with when trying each way
  function vWay() { var w = vOpt().way; return VWAYS[w] ? w : vWay0(); }
  function vWayOk() { // words came: this way works here (with a recording, only if the app's own stream heard sound too)
    if (!V.on || V.eng !== 'chrome' || !V.way || PREF.vWayOk === V.way) return;
    if (V.share && !V.lvHeard) return;
    PREF.vWayOk = V.way; savePref();
  }
  function vLevel() { // the app's own stream, read ten times a second (an analyser: no work on the audio itself)
    try {
      var src = V.ctx.createMediaStreamSource(V.stream), an = V.ctx.createAnalyser(); an.fftSize = 1024; src.connect(an);
      var buf = new Float32Array(an.fftSize), nf = 0.004;
      V.lvSrc = src; V.talkMs = 0; V.lvHeard = false; V.wordsAt = 0;
      V.lvT = setInterval(function () {
        if (!V.on || V.closing || !V.share) return;
        an.getFloatTimeDomainData(buf); var sum = 0; for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        var rms = Math.sqrt(sum / buf.length), loud = rms > Math.max(0.015, nf * 3);
        if (!loud) nf = nf * 0.97 + rms * 0.03;
        if (rms > 0.003) V.lvHeard = true;
        if (V.paused) return;
        if (loud) V.talkMs += 100;
        vWayCheck();
      }, 100);
    } catch (e) {}
  }
  function vWayCheck() {
    if (!V.share || V.closing || V.paused) return;
    var now = Date.now(), quiet = now - Math.max(V.wordsAt || 0, V.wayAt || 0);
    if (V.talkMs >= 2500 && quiet > 6000) { vNextWay('your voice reached the app but no words came' + (V.noSp ? ', ' + V.noSp + '× “no speech”' : '')); return; } // speech on the app's mic, no words from Phone speech
    if (V.way === 'plain' && (V.finals || 0) >= 3 && !V.lvHeard && now - V.wayAt > 8000) vNextWay('the recording stayed silent'); // words, but the app's own stream got nothing
  }
  function vNextWay(why) {
    if (!V.on || !V.share) return;
    var next = VWAY_ORDER[VWAY_ORDER.indexOf(V.way) + 1] || 'words', from = V.way;
    V.way = next; V.wayAt = Date.now(); V.talkMs = 0; V.noSp = 0; V.finals = 0; V.sFails = 0; V.sStop = false;
    if (V.rec) { var r0 = V.rec; V.rec = null; r0.onend = null; r0.onerror = null; r0.onresult = null; try { r0.abort(); } catch (e) {} }
    if (next === 'words') {
      V.share = false; V.noAudio = true;
      var st = V.stream, done = vEndRecording(); clearInterval(V.lvT);
      done.then(function () { try { if (V.lvSrc) V.lvSrc.disconnect(); if (st) st.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} if (V.stream === st) V.stream = null; });
    }
    vSay('Phone speech: ' + VWAYS[from].toLowerCase() + ' didn’t work here (' + why + '), so trying ' + VWAYS[next].toLowerCase() + (next === 'words' ? ': only the words are kept, no ▶.' : '; the recording goes on.'), true);
    setTimeout(function () { if (V.on && !V.rec && !V.closing && (!V.paused || V.listenUntil > Date.now())) vSpeech(); }, 400);
  }
  // (3.54, #5) Pieces go to the engine at once, up to three at a time, and are written in the order they were said.
  // Each try has its own time limit (45 s), so a slow answer is waited for but never forever.
  function vPiece(p) {
    V.pending++; vTick();
    var eng = V.eng, me = V;
    var job = new Promise(function (res) { me.waiting.push(res); vPump(me); }).then(async function () {
      var text = '', tries = 0;
      while (tries < 2) {
        var ac = window.AbortController ? new AbortController() : null, tm = ac && setTimeout(function () { ac.abort(); }, 45000);
        try { text = await vTranscribe(eng, p.wav, ac && ac.signal); clearTimeout(tm); vUseAdd(eng, p.secs); break; }
        catch (e) {
          clearTimeout(tm); tries++;
          var msg = e.name === 'AbortError' ? VENG[eng].name + ' didn’t answer in time.' : e.message;
          if (e.status === 401 || e.status === 403 || /No .* key/.test(e.message) || tries >= 2) { vSay(msg); text = null; break; }
          await new Promise(function (r) { setTimeout(r, 1200); });
        }
      }
      me.inFlight--; vPump(me);
      return text;
    });
    me.q = me.q.then(function () { return job; }).then(function (text) {
      me.pending--;
      if (!me.on || (me.clip && T.stop)) return; // (3.57) Transcribe stopped: the rest is dropped
      if (text === null) { if (!p.listen) vApply('(not written: ▶ to listen)', p, true); vTick(); return; }
      text = vRoman(text).replace(/^["'“]+|["'”]+$/g, '').trim();
      if (/^(?:\(|\[)?(?:no speech|silence|music|inaudible)(?:\)|\])?\.?$/i.test(text)) text = '';
      if (text) vApply(text, p);
      vTick();
    });
  }
  function vPump(me) { while (me.inFlight < 3 && me.waiting.length) { me.inFlight++; me.waiting.shift()(); } }
  function vApply(text, p, failed) { // words in: commands done, the rest written on the card
    if (!V.on) return;
    if (!vOnNote()) { V.later.push([text, p, failed]); return; } // the note isn't open: written when it is
    if (p.listen) { // paused after lowering the phone: only "continue" counts
      if (VCMD.cont.test(text)) { vResume(); vSay('Continuing.'); } return;
    }
    if (vOpt().gap && V.lastSeg && p.at - V.lastSeg > vOpt().gap * 1000 + 900 && V.cardId) V.forceCard = true; // a long pause: a new card (only if chosen, #218)
    V.lastSeg = p.at;
    if (!failed && !V.clip && VCMD.stop.test(text)) { var before = text.split(VCMD.stop)[0]; if (before.trim()) vWrite(before, p); vFinish(); return; }
    var sentences = failed ? [text] : text.split(/(?<=[.?!।])\s+/);
    sentences.forEach(function (snt) {
      if (!failed && VCMD.link.test(snt)) { vLinkBy(snt); return; }
      var rest = snt;
      while (rest) {
        var m = null, kind = null;
        ['rec', 'col', 'card'].forEach(function (k) { if (failed) return; var mm = VCMD[k].exec(rest); if (mm && (!m || mm.index < m.index)) { m = mm; kind = k; } });
        if (!m) { vWrite(rest, p); break; }
        vWrite(rest.slice(0, m.index), p);
        if (kind === 'rec') { if (V.clip) vNewCol(); else if (!V.closing) vNewRecording(); } else if (kind === 'col') vNewCol(); else V.forceCard = true;
        rest = rest.slice(m.index + m[0].length).replace(/^[\s,.;:!?-]+/, '');
      }
    });
    vTick();
  }
  function vColX() { return V.origin.x + V.col * 360; }
  function vNewCol() { if (!V.on) return; V.col++; V.colIds = []; V.forceCard = true; }
  function vShowCard(id) { if (V.clip) { if (V.count <= 1 && !V.shown) { V.shown = 1; S.canvas.voiceShow(id, 0); } return; } if (Date.now() - V.pageTouch > 5000) S.canvas.voiceShow(id, vBig() && !V.hidden ? V.barH / 2 : 0); } // kept clear of the bar
  function vWrite(t, p) {
    t = String(t || '').replace(/^[\s,.;:-]+/, '').replace(/\s+$/, ''); if (!t) return;
    var cap = t.length > 1 ? t[0].toUpperCase() + t.slice(1) : t; // a card starts with a capital; words added to it don't get one (#218)
    var adding = !V.hold && V.cardId && !V.forceCard;
    if (!adding) t = cap;
    var o = vOpt(), au = V.clip ? { f: V.clip, s: p.s, e: p.e } : V.mr && o.keep && !V.noAudio ? { f: '', s: p.s, e: p.e } : null; // (3.57) a transcribed clip: the card plays its part of the clip
    if (V.hold) { // the first words fill the "Listening…" card (moved on if a new column was asked for first)
      var hid = V.hold; V.hold = null;
      if (V.col) S.canvas.voiceRemove(hid);
      else if (S.canvas.voiceSet(hid, t, au)) {
        V.cardId = hid; V.cardText = t; V.forceCard = false; if (au) { V.recIds.push(hid); V.parts[hid] = 1; } V.count++; vLive(); vShowCard(hid); return;
      }
    }
    if (!V.cardId || V.forceCard) {
      V.forceCard = false;
      if (V.colIds.length >= o.perCol) { V.col++; V.colIds = []; }
      var y = V.colStart;
      if (V.colIds.length) { var last = S.canvas.voiceBoxes().filter(function (b) { return b.id === V.colIds[V.colIds.length - 1]; })[0]; if (last) y = last.y + last.h + 24; }
      if (V.cardText) V.lines.push(V.cardText);
      var c = S.canvas.voiceCard(vColX(), y, t, { au: au });
      if (au) V.parts[c.id] = 1;
      V.cardId = c.id; V.cardText = t; V.colIds.push(c.id); if (au) V.recIds.push(c.id); V.count++; vLive();
      vShowCard(c.id);
    } else {
      // (3.56, #218) added to the end of the card as it is now, so words typed into it meanwhile are kept
      var cur = S.canvas.voiceBoxes().filter(function (b) { return b.id === V.cardId; })[0];
      // (3.58) Its recording parts: this recording's part grows to the end of these words; a card that already plays an
      // earlier recording (or another clip) gets a new part after its others, so ▶ plays them all in order.
      var au2 = null;
      if (au) {
        var pl = cur && cur.au ? cur.au.map(function (q) { return { f: q.f, s: q.s, e: q.e }; }) : [], lp = pl[pl.length - 1];
        if (V.parts[V.cardId] && lp) lp.e = p.e; else { pl.push({ f: au.f, s: au.s, e: au.e }); V.parts[V.cardId] = 1; }
        au2 = pl;
      }
      var got = S.canvas.voiceAppend(V.cardId, t, au2);
      if (!got) { V.cardId = null; vWrite(t, p); return; }
      V.cardText = got.md; if (!V.count) { V.count = 1; vLive(); }
      if (au2 && V.recIds.indexOf(V.cardId) < 0) V.recIds.push(V.cardId);
    }
  }
  function vLinkBy(snt) {
    if (!V.cardId) { vSay('Say the point first, then what it connects to.'); return; }
    var target = vFindCard(vWords(snt));
    if (!target) { vSay('Couldn’t find the earlier point for: “' + snt.slice(0, 80) + '”'); return; }
    var how = vOpt().link;
    if (how === 'line' || how === 'both') S.canvas.voiceLink(V.cardId, target.id);
    if (how === 'near' || how === 'both') {
      var taken = S.canvas.voiceBoxes(), x = target.x + target.w + 40, y = target.y;
      while (taken.some(function (b) { return b.id !== V.cardId && x < b.x + b.w && x + 300 > b.x && y < b.y + b.h && y + 120 > b.y; })) y += 140;
      S.canvas.voiceMove(V.cardId, x, y);
    }
    vSay('Connected to: “' + target.md.slice(0, 60) + (target.md.length > 60 ? '…' : '') + '”');
  }
  function vPause(why) {
    if (!V.on || V.paused || V.closing) return;
    if (V.cut) V.cut(); // what was being said before the pause still gets written
    V.recAcc = vRecSec(); V.paused = true; V.pauseWhy = why; V.pausedAt = Date.now(); V.recAt = 0; V.listenUntil = 0; V.speaking = false; V.interim = '';
    try { if (V.mr && V.mr.state === 'recording') V.mr.pause(); } catch (e) {}
    if (V.rec) { try { V.rec.stop(); } catch (e) {} }
    if (navigator.vibrate) navigator.vibrate(60);
    vTick();
  }
  function vResume() {
    if (!V.on || !V.paused || V.closing) return;
    V.paused = false; V.pauseWhy = ''; V.listenUntil = 0; V.recAt = Date.now(); if (vOpt().gap) V.forceCard = true; V.lastSpeech = Date.now(); V.buzzAt = Date.now();
    try { if (V.mr && V.mr.state === 'paused') V.mr.resume(); } catch (e) {}
    if (V.eng === 'chrome' && !V.rec) { V.sStop = false; V.sFails = 0; vSpeech(); }
    if (navigator.vibrate) navigator.vibrate([30, 60, 30]);
    vTick();
  }
  function vEvery() { // reminders, so a recording left on is noticed: a buzz every few minutes, a pause after silence, an end after a long pause
    if (!V.on) return;
    if (V.closing) { vTick(); return; }
    var o = vOpt(), now = Date.now();
    if (!V.paused && o.buzz > 0 && now - V.buzzAt > o.buzz * 60000) { V.buzzAt = now; if (navigator.vibrate) navigator.vibrate([80, 120, 80]); }
    if (!V.paused && o.idle > 0 && !V.audioOnly && now - V.lastSpeech > o.idle * 60000 && !V.pending) vPause('idle');
    if (V.paused && now - V.pausedAt > 20 * 60000) { vFinish(); toast('The voice note ended after 20 minutes paused.', null, null, 8000); return; }
    if (V.paused && V.listenUntil && now > V.listenUntil) { V.listenUntil = 0; if (V.rec) { try { V.rec.stop(); } catch (e) {} } }
    if (o.pocket && vBig() && !V.paused && now - V.touch > 15000 && vOnNote() && !V.hidden) $('vPocket').classList.remove('hidden');
    vTick();
  }
  // Lowering the phone pauses; raising it listens for "continue" for a few seconds (or goes on at once, in Settings).
  var vGz = 9, vLowAt = 0;
  function vOnMotion(e) {
    var g = e.accelerationIncludingGravity; if (!g || g.z == null || !V.on) return;
    vGz = vGz * 0.85 + g.z * 0.15;
    var o = vOpt(), now = Date.now();
    if (vGz < 2) { if (!vLowAt) vLowAt = now; if (o.lower && !V.paused && now - vLowAt > 1500) vPause('lowered'); }
    else if (vGz > 4.5) {
      vLowAt = 0;
      if (V.paused && V.pauseWhy === 'lowered' && !V.listenUntil) {
        if (o.raise === 'now') vResume();
        else { V.listenUntil = now + 8000; if (navigator.vibrate) navigator.vibrate(25); if (V.eng === 'chrome' && !V.rec) vSpeech(); vTick(); }
      }
    }
  }
  function vMotion(on) { if (on) window.addEventListener('devicemotion', vOnMotion); else window.removeEventListener('devicemotion', vOnMotion); }
  async function vWake(on) {
    try {
      if (on && navigator.wakeLock && V.on) { V.lock = await navigator.wakeLock.request('screen'); }
      else if (!on && V.lock) { V.lock.release(); V.lock = null; }
    } catch (e) {}
  }
  document.addEventListener('visibilitychange', function () {
    if (!V.on || V.closing) return;
    if (document.visibilityState === 'hidden') { vPause('away'); }
    else { vWake(true); V.hidden = false; vSay('The screen went off or the app was left, so the voice note paused. Tap Continue.'); }
  });
  function vStopAll() {
    clearInterval(V.timer); clearInterval(V.lvT);
    try { if (V.proc) { V.proc.disconnect(); V.src.disconnect(); } } catch (e) {}
    try { if (V.rec) { V.rec.onend = null; V.rec.stop(); } } catch (e) {}
    try { if (V.ctx) V.ctx.close(); } catch (e) {}
    try { if (V.stream) V.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    vMotion(false); vWake(false);
    V.on = false; vLive(); updatePenQuick();
    if ($('vbar')) { $('vbar').classList.add('hidden'); $('voicePill').classList.add('hidden'); $('vPocket').classList.add('hidden'); }
    var root = document.documentElement; root.classList.remove('vbar-on', 'vbar-lift'); root.style.removeProperty('--vbar-h'); if ((PREF.tl || 'rail') === 'ws') wsFitSoon();
  }
  // (3.54, #6) Finish ends the piece being spoken and sends it, waits for every piece to be written (each has its own
  // time limit) and for the recording to reach Drive; the pill says "writing the last words" until then.
  async function vFinish() {
    if (!V.on || V.closing) return;
    var me = V;
    if (me.cut) me.cut();
    me.closing = true; vTick();
    if (me.rec) await new Promise(function (res) { me.sDone = res; try { me.rec.stop(); } catch (e) { res(); } setTimeout(res, 4000); }); // Phone speech: its last words arrive as it stops
    me.recAcc = vRecSec(); me.recAt = 0; me.paused = true;
    // (3.58) The recording stops being added to now, but is sent to Drive only after the last pieces are written, so the
    // cards they make learn its file too (before, a card written after Finish was tapped had no ▶).
    try { if (me.mr && me.mr.state === 'recording') me.mr.pause(); } catch (e) {}
    if (me.proc) { try { me.proc.disconnect(); me.src.disconnect(); } catch (e) {} me.proc = null; }
    await me.q; while (me.pending) { await me.q; await new Promise(function (r) { setTimeout(r, 50); }); }
    var ending = vEndRecording();
    try { if (me.proc) { me.proc.disconnect(); me.src.disconnect(); } } catch (e) {}
    vMotion(false); $('vPocket').classList.add('hidden');
    await me.q; while (me.pending) { await me.q; await new Promise(function (r) { setTimeout(r, 50); }); } // every piece, in order (none can be added now)
    await ending;
    if (me.later.length && !vOnNote()) { var n = noteById(me.noteId); if (n) { openNote(n); await new Promise(function (r) { setTimeout(r, 450); }); } vTick(); }
    if (me.hold && S.canvas && S.cur && S.cur.id === me.noteId) { // nothing was heard
      if (me.newNote) S.canvas.voiceSet(me.hold, 'Nothing was heard in this voice note.');
      else S.canvas.voiceRemove(me.hold);
    }
    if (window.QNUsage) { QNUsage.voice(me.audioOnly ? 'audio' : me.eng, me.recAcc); QNUsage.act('voice:finish', !!(me.count || me.placed)); }
    if (V === me) vStopAll();
    if (S.cur && S.cur.id === me.noteId) saveNow();
    if (me.audioOnly) toast(me.placed ? 'Recording done: the clip is on the page and in Drive › Attachments. Transcribe can write it later.' : me.lastRec && me.lastRec.src ? 'Recording done: it is in Drive › Attachments (the page was not open to place the clip).' : 'Nothing was recorded.', null, null, 6000); else
    if (me.count && vNoKey(me.eng)) toast('Voice note done, but the words weren’t written. ' + vNoKey(me.eng) + (me.lastRec && me.lastRec.src ? ' The recording is in Drive › Attachments.' : ''), null, null, 9000); else
    toast(me.count ? 'Voice note done: ' + me.count + (me.count === 1 ? ' card' : ' cards') + (me.lastRec && me.lastRec.src ? '; the recording is in Drive › Attachments.' : '.') : 'Nothing was heard, so no cards were made.' + (me.noAudio ? '' : ' Check the microphone, or try another engine in Settings › Voice notes.'), null, null, 6000);
  }
  // A card's part of the recording (▶ on the card). (3.56, #220) ▶ opens a small player on the card: pause/play,
  // a slider over just this card's part to go back and forth, the time, and × to close.
  var vPlayer = null;
  function vPlayClose() {
    var p = vPlayer; vPlayer = null; if (!p) return;
    try { p.pause(); } catch (e) {}
    if (p.bar) p.bar.remove(); if (p.btn) p.btn.classList.remove('hidden');
  }
  // (3.58) A card can have several parts (added to later, or cards combined), each a stretch of a recording or clip:
  // they play one after another and the slider runs over all of them.
  function voicePlay(list, btn) {
    list = (Array.isArray(list) ? list : list ? [list] : []).filter(function (q) { return q && q.f; });
    if (!list.length) { toast('The recording is still on its way to Drive.'); return; }
    if (vPlayer && vPlayer.btn === btn) { vPlayClose(); return; }
    vPlayClose();
    var card = btn.parentElement, P = list.map(function (q) { var s0 = Math.max(0, (q.s || 0) - 0.3); return { f: q.f, s: s0, e: q.e ? q.e + 0.5 : 0 }; });
    var bar = document.createElement('div'); bar.className = 'au-bar';
    bar.innerHTML = '<button type="button" class="au-pp" aria-label="Pause">❚❚</button><input type="range" min="0" step="0.1" value="0" aria-label="Go back and forth in this card’s recording"><span class="au-t">0:00</span><button type="button" class="au-x" aria-label="Close the player">×</button>';
    card.appendChild(bar); btn.classList.add('hidden');
    var pp = bar.querySelector('.au-pp'), rg = bar.querySelector('input'), tt = bar.querySelector('.au-t'), drag = false;
    ['pointerdown', 'mousedown', 'touchstart', 'dblclick'].forEach(function (t) { bar.addEventListener(t, function (ev) { ev.stopPropagation(); }, { passive: true }); });
    var me = { btn: btn, bar: bar, i: 0, pause: function () { if (me.a) me.a.pause(); } }; vPlayer = me;
    function plen(k) { var q = P[k], a = me.au && me.au[k], d = a && isFinite(a.duration) ? a.duration : 0, e = q.e || d; return Math.max(0.1, (d ? Math.min(e, d) : e) - q.s); }
    function before(k) { var t = 0; for (var j = 0; j < k; j++) t += plen(j); return t; }
    function total() { return before(P.length); }
    function at() { return me.a ? before(me.i) + Math.max(0, Math.min(plen(me.i), me.a.currentTime - P[me.i].s)) : 0; }
    var cid = card.dataset.id;
    function show() {
      if (vPlayer !== me) return; // closed: a late pause or time event must not bring the bar back
      if (!bar.isConnected) { // the card was drawn again (e.g. after the recording reached Drive): the player moves to it; the note closed: it stops
        var nc = cid && document.querySelector('#canvasWrap .box[data-id="' + cid + '"]');
        if (!nc) return vPlayClose();
        nc.appendChild(bar); var nb = nc.querySelector('.au-play'); if (nb) { nb.classList.add('hidden'); me.btn = nb; }
      }
      if (!me.a) return; var t = at(); rg.max = total().toFixed(1); if (!drag) rg.value = t.toFixed(1); tt.textContent = vClock(t) + ' / ' + vClock(total()) + (P.length > 1 ? ' · ' + (me.i + 1) + '/' + P.length : ''); pp.textContent = me.a.paused ? '▶' : '❚❚'; pp.setAttribute('aria-label', me.a.paused ? 'Play' : 'Pause'); }
    me.au = [];
    function load(k) { // the audio for part k (parts of the same file share one), ready to seek
      if (me.au[k]) return Promise.resolve(me.au[k]);
      for (var j = 0; j < P.length; j++) if (me.au[j] && P[j].f === P[k].f) { me.au[k] = me.au[j]; return Promise.resolve(me.au[k]); }
      return attachmentUrl(refName(P[k].f)).then(function (u) {
        if (!u) throw new Error('missing');
        var a = new Audio(u); me.au[k] = a;
        a.addEventListener('timeupdate', function () { if (me.a !== a) return; var q = P[me.i]; if (q.e && a.currentTime >= q.e && !a.paused) next(); show(); });
        ['play', 'pause'].forEach(function (t) { a.addEventListener(t, function () { if (me.a === a) show(); }); });
        a.addEventListener('ended', function () { if (me.a === a) next(); });
        return new Promise(function (res) {
          a.addEventListener('loadedmetadata', function () { // a recording made in the browser may not know its length: find it first
            if (a.duration === Infinity) { a.currentTime = 1e7; a.addEventListener('durationchange', function once() { a.removeEventListener('durationchange', once); res(a); }); } else res(a);
          }, { once: true });
          a.addEventListener('error', function () { res(a); }, { once: true });
        });
      });
    }
    function go(k, off, play) {
      if (vPlayer !== me) return;
      return load(k).then(function (a) {
        if (vPlayer !== me) return;
        if (me.a && me.a !== a) me.a.pause();
        me.i = k; me.a = a; try { a.currentTime = P[k].s + (off || 0); } catch (e) {}
        if (play) a.play().catch(function () {});
        show();
      }).catch(function () { if (vPlayer === me) { vPlayClose(); toast('Couldn’t find the recording in Drive.'); } });
    }
    function next() { if (me.i + 1 < P.length) go(me.i + 1, 0, true); else { me.a.pause(); show(); } }
    bar.addEventListener('click', function (ev) {
      ev.stopPropagation(); ev.preventDefault();
      if (ev.target.closest('.au-x')) return vPlayClose();
      if (ev.target.closest('.au-pp') && me.a) { if (me.a.paused) { if (at() >= total() - 0.05) go(0, 0, true); else me.a.play().catch(function () {}); } else me.a.pause(); show(); }
    });
    function seek(t) { var k = 0; while (k < P.length - 1 && t >= before(k + 1)) k++; var off = t - before(k); if (k === me.i && me.a) { try { me.a.currentTime = P[k].s + off; } catch (e) {} show(); } else go(k, off, me.a && !me.a.paused); }
    rg.addEventListener('input', function () { drag = true; seek(+rg.value); });
    rg.addEventListener('change', function () { drag = false; });
    go(0, 0, true);
  }
  canvasHooks.voicePlay = voicePlay;
  setTimeout(function () { // a voice note left on when the app was closed: say so (what was written is on its page)
    try { var l = JSON.parse(localStorage.getItem(VLIVE) || 'null'); if (!l || V.on) return; localStorage.removeItem(VLIVE);
      var n = l.note && noteById(l.note); toast('A voice note was still on when the app closed; it stopped' + (l.cards ? ' after ' + l.cards + (l.cards === 1 ? ' card.' : ' cards.') : '.'), n ? 'Open' : null, n ? function () { openNote(n); } : null, 9000);
    } catch (e) {}
  }, 2500);

  // Settings › Voice notes (3.54, #3): in sections like the main Settings sheet, ◉/○ choices, saved as you choose.
  // (3.71) Delete recordings from Drive after N days (Settings › Voice notes › Recording; Never by default). Only recordings
  // made on this device are listed (qn-recs: file name → when it was made), so sound files added to a page are never touched.
  // Once a day, when signed in and online, those past the time go to Drive's trash (restorable there for 30 days); the words
  // on the cards stay, their ▶ no longer plays.
  function recList() { try { return JSON.parse(localStorage.getItem('qn-recs') || '{}') || {}; } catch (e) { return {}; } }
  function recSave(m) { try { localStorage.setItem('qn-recs', JSON.stringify(m)); } catch (e) {} }
  function recAdd(name) { var m = recList(); if (!m[name]) { m[name] = Date.now(); recSave(m); } }
  async function recSweep(force) {
    var days = vOpt().del; if (!days || Drive.demo || !navigator.onLine || !Drive.signedIn()) return 0;
    try { if (!force && Date.now() - (+localStorage.getItem('qn-recs-at') || 0) < 20 * 3600 * 1000) return 0; localStorage.setItem('qn-recs-at', String(Date.now())); } catch (e) {}
    var m = recList(), old = Object.keys(m).filter(function (k) { return Date.now() - m[k] > days * 86400000 && !upPending[k]; });
    if (!old.length) return 0;
    attIndex = null; var map = await attachments(), n = 0;
    for (var i = 0; i < old.length; i++) {
      var name = old[i], id = map[name];
      try {
        if (id) { await Drive.trash(id); n++; }
        else { var hasLocal = false; try { hasLocal = !!(window.caches && await (await caches.open(UPC)).match('/up/' + name)); } catch (e) {} if (hasLocal) continue; } // not in Drive yet: wait
        delete m[name];
        if (imgCache[name]) { try { URL.revokeObjectURL(imgCache[name]); } catch (e) {} delete imgCache[name]; }
      } catch (e) { break; } // offline or signed out midway: the rest next time
    }
    recSave(m); attIndex = null;
    if (n) toast(n === 1 ? 'One old voice recording went to Drive’s trash (Settings › Voice notes).' : n + ' old voice recordings went to Drive’s trash (Settings › Voice notes).', null, null, 5000);
    return n;
  }
  function vSetOpt(k, v) { var o = {}; Object.keys(PREF.voice || {}).forEach(function (x) { o[x] = PREF.voice[x]; }); o[k] = v; PREF.voice = o; savePref(); }
  function vSettings() {
    var o = vOpt(), k = vKeys(), keepY = $('sheet') && !$('sheetBack').classList.contains('hidden') && $('sheet').querySelector('.vset') ? $('sheet').scrollTop : 0;
    function opt(key, v, label, note) { var on = String(o[key]) === String(v); return '<button type="button" data-act="vopt" data-k="' + key + '" data-v="' + esc(String(v)) + '" aria-pressed="' + on + '">' + (on ? '◉ ' : '○ ') + esc(label) + (note ? ' <span style="color:var(--muted);font-weight:400">· ' + esc(note) + '</span>' : '') + '</button>'; }
    function pick(h, row) { return '<div class="pick' + (row ? ' vrow' : '') + '" style="margin:0">' + h + '</div>'; } // row: short choices side by side
    function sub(t) { return '<p style="margin-top:10px !important">' + t + '</p>'; }
    function field(name, label, type, val, ph) { return '<label class="vfield"><span>' + label + '</span><input name="' + name + '" type="' + type + '" autocomplete="off" spellcheck="false" value="' + esc(String(val == null ? '' : val)) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + (type === 'number' ? ' min="0" step="0.5" inputmode="decimal"' : '') + '></label>'; }
    var GM = [['gemini-flash-latest', 'Flash', 'quick, no thinking first'], ['gemini-flash-lite-latest', 'Flash-Lite', 'quickest']];
    openSheet('<div class="vset"><h2>Voice notes</h2>' +
      '<div class="set"><b>Engine and keys</b><p>Which service writes down what you say. Keys stay on this device, never in Drive.</p>' +
        pick(Object.keys(VENG).map(function (e) { return opt('eng', e, VENG[e].name, VENG[e].pick); }).join('')) +
        sub('Keys') + field('k_gemini', 'Gemini', 'password', k.gemini, 'from aistudio.google.com') + field('k_groq', 'Groq', 'password', k.groq, 'from console.groq.com') + field('k_sarvam', 'Sarvam', 'password', k.sarvam, 'from dashboard.sarvam.ai') +
        sub('Gemini model') + pick(GM.map(function (m) { return opt('gm', m[0], m[1], m[2]); }).join('') + (GM.some(function (m) { return m[0] === o.gm; }) ? '' : opt('gm', o.gm, o.gm, 'your own'))) +
        field('gmx', 'Another model', 'text', '', 'its name, e.g. gemini-3.5-flash') +
        sub('Groq model') + pick(opt('gq', 'whisper-large-v3', 'Whisper large v3', 'more accurate') + opt('gq', 'whisper-large-v3-turbo', 'Whisper large v3 turbo', 'faster')) +
        sub('Phone speech listens for') + pick(opt('lang', 'hi-IN', 'Hindi (India)') + opt('lang', 'en-IN', 'English (India)')) +
        sub('Phone speech keeps the recording by') + pick(opt('way', 'auto', 'Trying each way', 'in use on this phone: ' + VWAYS[vWay0()].toLowerCase()) + VWAY_ORDER.map(function (w) { return opt('way', w, VWAYS[w]); }).join('')) +
        '<p style="margin-top:6px !important">Plain mic alongside: Phone speech opens the microphone and the app records next to it. One shared stream: both use the app’s microphone. Words only: no recording, always works. With “Trying each way” the app moves to the next one when Phone speech hears nothing, and remembers what worked on this phone.</p></div>' +
      '<div class="set"><b>Usage and what to keep in mind</b><p>Counted on this device, for each engine.</p>' +
        Object.keys(VENG).map(function (e) { return '<div class="vuse"><b>' + esc(VENG[e].long) + '</b><small class="vu">' + esc(vUseLine(e)) + '</small>' + vMind(e, true) + '</div>'; }).join('') +
        field('rate', 'Sarvam price, ₹ an hour', 'number', o.rate) + '<button type="button" data-act="vreset">Reset usage counts</button></div>' +
      '<div class="set"><b>Cards</b><p>How what you say is laid out on the page.</p>' +
        sub('Cards in a column') + pick([3, 5, 8, 12].map(function (n) { return opt('perCol', n, String(n)); }).join(''), 1) +
        sub('A pause starts a new card') + pick([[0, 'Never'], [2, '2 s'], [3, '3 s'], [4, '4 s'], [6, '6 s'], [10, '10 s']].map(function (x) { return opt('pgap', x[0], x[1]); }).join(''), 1) +
        '<p style="margin-top:6px !important">One recording writes into one card. New card, “agla point”, a new column or a new recording start the next one.</p>' +
        sub('“Connect to …” does') + pick(opt('link', 'line', 'Draws a connector') + opt('link', 'near', 'Moves the card beside the earlier one') + opt('link', 'both', 'Both')) + '</div>' +
      '<div class="set"><b>While walking</b><p>The recording bar sits at the bottom of the page; Big buttons makes it large and easy to hit while walking.</p>' +
        sub('The bar starts as') + pick(opt('bar', 'auto', 'Automatic', 'big on a phone') + opt('bar', 'small', 'Small bar') + opt('bar', 'big', 'Big buttons')) +
        sub('Lowering the phone') + pick(opt('lower', true, 'Pauses') + opt('lower', false, 'Does nothing')) +
        sub('Raising it again') + pick(opt('raise', 'say', 'Listens for “continue”') + opt('raise', 'now', 'Goes on at once')) +
        sub('Pocket lock after 15 seconds untouched (Big buttons)') + pick(opt('pocket', true, 'Yes') + opt('pocket', false, 'No')) +
        sub('Buzz while recording') + pick([[0, 'Never'], [2, 'Every 2 min'], [5, 'Every 5 min'], [10, 'Every 10 min']].map(function (x) { return opt('buzz', x[0], x[1]); }).join(''), 1) +
        sub('Pause when there is no speech for') + pick([[0, 'Never'], [2, '2 min'], [3, '3 min'], [5, '5 min'], [10, '10 min']].map(function (x) { return opt('idle', x[0], x[1]); }).join(''), 1) +
        '<p style="margin-top:10px !important">After 20 minutes paused the voice note ends by itself.</p></div>' +
      '<div class="set"><b>Recording</b><p>One light recording per voice note (about 7 MB an hour), saved to Drive › Attachments and not kept on the phone; ▶ on each card plays its part, with pause and a slider. Phone speech keeps it too where the phone lets it share the microphone; otherwise only the text.</p>' +
        pick(opt('keep', true, 'Keep the recording in Drive') + opt('keep', false, 'Only the text')) +
        sub('Delete recordings from Drive after') + pick([[0, 'Never'], [30, '30 days'], [90, '90 days'], [365, '1 year']].map(function (x) { return opt('del', x[0], x[1]); }).join(''), 1) +
        '<p style="margin-top:6px !important">Only recordings made on this ' + (devClass() === 'phone' ? 'phone' : 'device') + ' since version 3.71 (' + Object.keys(recList()).length + ' so far) go, once a day, to Drive’s trash, where they can be brought back for 30 days. The words on the cards stay; their ▶ no longer plays. Sound files you add to a page are never deleted.</p>' +
        '<p style="margin-top:10px !important">The screen stays on during a voice note: a browser stops the microphone when the screen locks.</p></div>' +
      '<div class="row"><button type="button" data-act="close">Done</button></div></div>',
    function (act, b) {
      if (act === 'vreset') { try { localStorage.removeItem(VUSE); } catch (e) {} vSettings(); toast('Usage counts reset.'); return; }
      if (act !== 'vopt') return;
      var key = b.dataset.k, v = b.dataset.v;
      vSetOpt(key, v === 'true' ? true : v === 'false' ? false : /^(perCol|gap|pgap|buzz|idle|del)$/.test(key) ? +v : v);
      if (key === 'del' && +v) recSweep(true).catch(function () {});
      if (key === 'bar' && V.on) V.big = null;
      vSettings(); if (V.on) vTick();
    });
    var sh = $('sheet'); sh.scrollTop = keepY;
    sh.oninput = function (e) { // keys and the price save as they are typed
      var f = e.target;
      if (/^k_/.test(f.name)) { var ks = vKeys(); ks[f.name.slice(2)] = f.value.trim(); try { localStorage.setItem(VKEY, JSON.stringify(ks)); } catch (x) {} }
      else if (f.name === 'rate') { var r = parseFloat(f.value); if (isFinite(r) && r >= 0) vSetOpt('rate', r); }
    };
    sh.onchange = function (e) { if (e.target.name === 'gmx' && e.target.value.trim()) { vSetOpt('gm', e.target.value.trim()); vSettings(); } };
  }

  // ---------- The note menu (bottom-left) ----------
  function markPage() { // which pattern and paper are on
    var t = String((S.cur && S.cur.page) || '').split(/\s+/), st = t.filter(function (x) { return /^(grid|dots|lines)$/.test(x); })[0] || '', pp = t.filter(function (x) { return !/^(grid|dots|lines)$/.test(x); })[0] || '';
    document.querySelectorAll('#pageRow [data-pg]').forEach(function (x) { x.setAttribute('aria-pressed', x.dataset.pg === st); });
    document.querySelectorAll('#pageRow [data-pp]').forEach(function (x) { x.setAttribute('aria-pressed', x.dataset.pp === pp); });
  }
  function closeMenu() { $('noteMenu').classList.add('hidden'); $('menuFab').setAttribute('aria-expanded', 'false'); }
  $('menuFab').onclick = function () {
    var open = $('noteMenu').classList.contains('hidden');
    $('noteMenu').classList.toggle('hidden', !open);
    if (open) markPage();
    $('menuFab').setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  document.addEventListener('pointerdown', function (e) {
    if (!$('noteMenu').classList.contains('hidden') && !e.target.closest('#noteMenu, #menuFab')) closeMenu();
    if (!$('pop').classList.contains('hidden') && !e.target.closest('#pop, #fmtBar')) $('pop').classList.add('hidden');
  }, true);
  $('noteMenu').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    var n = S.cur;
    if (b.dataset.pg != null || b.dataset.pp != null) { // the page: its pattern and paper, kept with the note
      var t = String(n.page || '').split(/\s+/).filter(Boolean), st = t.filter(function (x) { return /^(grid|dots|lines)$/.test(x); })[0] || '', pp = t.filter(function (x) { return !/^(grid|dots|lines)$/.test(x); })[0] || '';
      if (b.dataset.pg != null) st = b.dataset.pg; else pp = b.dataset.pp;
      n.page = [st, pp].filter(Boolean).join(' ');
      S.canvas.setPage(n.page); touchNote(n); markPage(); return;
    }
    closeMenu();
    if (b.dataset.m === 'labels') labelsSheet(n);
    if (b.dataset.m === 'bgg' || b.dataset.m === 'bgt') { closeMenu(); bgSheet(b.dataset.m === 'bgg' ? 'g' : 't'); return; }
    if (b.dataset.m === 'link' && S.cur) copyNoteLink(S.cur, null);
    if (b.dataset.m === 'linked' && S.cur) { closeMenu(); linkedFromSheet(S.cur); return; }
    if (b.dataset.m === 'newtab' && S.cur) { closeMenu(); newTabPick(); return; }
    if (b.dataset.m === 'move') pickFolder('Move note to…', folderOf(n), function (target) {
      if (target !== folderOf(n)) {
        if (n.fileId && !n.moveFrom) n.moveFrom = n.folderId;
        n.folderId = target; touchNote(n); renderMeta();
        toast('Moved to ' + folderName(target));
      }
      closeSheet();
    }, null, true);
    if (b.dataset.m === 'copy') {
      S.canvas.flush();
      var c = copyOf(n, (n.title || 'Note') + ' (copy)');
      openNote(c); touchNote(c); toast('Copy made');
    }
    if (b.dataset.m === 'history') historySheet(n);
    if (b.dataset.m === 'svgout') svgOut(); // (3.69)
    if (b.dataset.m === 'svgin') svgIn();
    if (b.dataset.m === 'delete') deleteNote(n);
  });
  function deleteNote(n) {
    if (n.isDraft) { closeNote(); showList(); return; }
    clearTimeout(S.saveTimer);
    var neverSynced = !n.fileId;
    if (S.canvas) S.canvas.flush();
    if (neverSynced) { delete notes[n.id]; store.del(n.id); }
    else { n.deleted = true; n.dirty = true; n.v++; store.put(n); sync.schedule(7000); }
    if (S.canvas) { S.canvas.destroy(); S.canvas = null; }
    S.cur = null; updatePenQuick();
    if (history.state && history.state.v === 'note') history.back(); else showList();
    S.view = 'list'; dockFeedback(); $('editorView').classList.add('hidden'); $('listView').classList.remove('hidden'); renderList();
    toast('Note deleted', 'Undo', function () {
      n.deleted = false; n.v++;
      if (neverSynced || !n.md5) n.dirty = true;
      notes[n.id] = n; store.put(n); renderList();
    }, 6500);
  }
  // Version history: Drive keeps earlier versions of each note's file (about 30 days, up to 100 versions).
  function historySheet(n) {
    if (!n.fileId) { openSheet('<h2>Version history</h2><p>This note hasn\'t reached Drive yet, so there are no earlier versions.</p><div class="row"><button type="button" data-act="close">Close</button></div>'); return; }
    if (S.canvas) S.canvas.flush();
    openSheet('<h2>Version history</h2><p>Getting the versions from Drive…</p>');
    Drive.revisions(n.fileId).then(function (revs) {
      revs = revs.slice().reverse();
      openSheet('<h2>Version history</h2><p>Drive keeps earlier versions for about 30 days. Tap one to look at it; restoring saves it as the newest version, so nothing is lost.</p><div class="pick">' +
        revs.map(function (r, i) {
          var d = new Date(r.modifiedTime);
          return '<button type="button" data-act="v" data-id="' + esc(r.id) + '">' + icon('history') + d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' +
            d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) + (i === 0 ? ' · current' : '') + '</button>';
        }).join('') + '</div><div class="row"><button type="button" data-act="close">Close</button></div>',
      function (act, b) { if (act === 'v') showVersion(n, b.dataset.id, b.textContent); });
    }).catch(function (e) {
      openSheet('<h2>Version history</h2><p>' + esc(e.code === 'offline' ? "You're offline." : e.code === 'auth' ? 'Sign in to Google first (tap the sync button at the top).' : e.message) + '</p><div class="row"><button type="button" data-act="close">Close</button></div>');
    });
  }
  function showVersion(n, revId, label) {
    openSheet('<h2>' + esc(label) + '</h2><p>Loading…</p>');
    Drive.readRevision(n.fileId, revId).then(function (text) {
      var old = N.parse(text, null);
      var body = LIB.md.render(String(old.body || '').replace(/<\/?(u|mark|span|s|sub|sup)[^>]*>/gi, '').slice(0, 5000));
      openSheet('<h2>' + esc(label) + '</h2>' + (old.title ? '<p><b>' + esc(old.title) + '</b></p>' : '') +
        '<div class="vprev">' + taskify(body) + (N.hasInk(old) ? window.QNInk.thumb(old.ink, 480, 240) : '') + '</div>' +
        '<div class="row"><button class="primary" type="button" data-act="restore">Restore this version</button><button type="button" data-act="back">Back</button></div>',
      function (act) {
        if (act === 'back') return historySheet(n);
        if (act !== 'restore') return;
        ['title', 'boxes', 'ink', 'links', 'labels', 'pinned', 'extra'].forEach(function (k) { n[k] = old[k]; });
        closeSheet();
        touchNote(n);
        if (S.cur === n) reopen();
        toast('Version restored');
      });
    }).catch(function (e) { openSheet('<h2>Version history</h2><p>' + esc(e.message) + '</p><div class="row"><button type="button" data-act="close">Close</button></div>'); });
  }

  // ---- (3.87) An artboard's size and background: on the Artboard tool's second shelf, and from Size and Background in its bar ----
  var ABSIZE = [['Phone', 412, 915], ['Tablet', 1280, 800], ['Web', 1440, 900], ['Slide', 1920, 1080], ['A4', 794, 1123], ['A5', 559, 794], ['Square', 1080, 1080], ['Story', 1080, 1920]];
  function abNow() { var a = S.canvas && S.canvas.ink().abPicked(); return a && !a.paper ? a : null; }
  function abParts() { // the controls: ready sizes, exact size, what is on it, background
    var a = abNow(), I = S.canvas && S.canvas.ink(), nx = I && I.abArmed(), grow = !!INKOPT.artboard.grow, chip = function (t, attr, on, cls) { return '<button type="button" class="ochip' + (cls || '') + '" ' + attr + (on == null ? '' : ' aria-pressed="' + !!on + '"') + '>' + t + '</button>'; }, G = function (x) { return '<div class="grp">' + x + '</div>'; };
    var h = '<div class="olabel">Ready sizes</div>' + G(ABSIZE.map(function (s) { var k = 17 / Math.max(s[1], s[2]), w = Math.max(7, s[1] * k), v = Math.max(7, s[2] * k), on = a ? Math.round(a.w) === s[1] && Math.round(a.h) === s[2] : nx && nx[0] === s[1] && nx[1] === s[2];
      return chip('<svg viewBox="0 0 22 22" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="' + (11 - w / 2).toFixed(1) + '" y="' + (11 - v / 2).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + v.toFixed(1) + '" rx="1.500"/></svg>' + s[0], 'data-abs="' + s[0] + '" title="' + s[1] + ' × ' + s[2] + '"', on, ' abz'); }).join(''));
    if (!a) return h;
    h += '<div class="olabel">Exact</div>' + G('<label class="op vnl">Width<input type="number" class="vnum" data-abk="w" min="10" step="1" value="' + Math.round(a.w * 10) / 10 + '"></label><label class="op vnl">Height<input type="number" class="vnum" data-abk="h" min="10" step="1" value="' + Math.round(a.h * 10) / 10 + '"></label>' + chip('Turn', 'data-abturn title="Upright to lying, and back"'));
    h += '<div class="olabel">What is on it</div>' + G(chip('Stays', 'data-abgrow="0" title="Only the frame changes"', !grow) + chip('Grows along', 'data-abgrow="1" title="Everything on it grows or shrinks with the frame"', grow));
    var bg = a.bg, B = ['#ffffff', '#fdf1dc', '#17324d'], any = typeof bg === 'string' && B.indexOf(bg) < 0;
    return h + '<div class="olabel">Background</div>' + G(chip('None', 'data-abbg=""', !bg) + B.map(function (c) { return '<button type="button" class="ochip abbg" data-abbg="' + c + '" aria-pressed="' + (bg === c) + '" aria-label="Background ' + c + '"><i style="background:' + c + '"></i></button>'; }).join('') +
      '<button type="button" class="swatch custom" data-anyc="ab" data-cur="' + (any ? bg : bg && typeof bg === 'object' ? esc(window.QNInk.grCss(bg)) : '') + '" aria-label="Any colour or gradient (opens Colours)" style="background:' + (any ? bg : bg && typeof bg === 'object' ? esc(window.QNInk.grCss(bg)) : 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)') + '"></button>');
  }
  function abTarget() { // the background, for the Colours card
    var a = abNow(); if (!a) return null; var id = a.id, I = S.canvas.ink(), cur = typeof a.bg === 'string' ? a.bg : a.bg ? a.bg.s[0][1] : '#ffffff', set = function (v, live) { if (S.canvas) S.canvas.ink().abSetBg(id, v, live); if (!live) abFresh(); };
    return { k: 'abbg', get: function () { return cur; }, set: function (c, done) { cur = c; set(c, !done); }, grad: { get: function () { var q = I.artboards().filter(function (x) { return x.id === id; })[0]; return q && q.bg && typeof q.bg === 'object' ? q.bg : null; }, set: function (g) { set(g); } } };
  }
  function abFresh() { if (PREF.tool === 'artboard' && $('tools').classList.contains('opts')) setTool('artboard'); var c = document.querySelector('.abcard'); if (c) { if (abNow()) c.lastChild.innerHTML = abParts(); else c.remove(); } }
  function abClick(b) { // one of its buttons; true: done
    var d = b.dataset, I = S.canvas && S.canvas.ink(), a = abNow(); if (!I) return false;
    if (d.abs) { var s = ABSIZE.filter(function (x) { return x[0] === d.abs; })[0]; if (a) I.abSetSize(a.id, s[1], s[2], INKOPT.artboard.grow); else { var nx = I.abArmed(), off = nx && nx[0] === s[1] && nx[1] === s[2]; I.abArm(off ? null : [s[1], s[2]]); if (!off) toast('Tap the page: the ' + s[0] + ' artboard’s top left corner goes there.'); } }
    else if (b.hasAttribute('data-abturn')) { if (a) I.abSetSize(a.id, a.h, a.w, INKOPT.artboard.grow); }
    else if (d.abgrow != null) { INKOPT.artboard.grow = d.abgrow === '1'; applyInk(); savePref(); }
    else if (d.abbg != null) { if (a) I.abSetBg(a.id, d.abbg || null); }
    else return false;
    abFresh(); return true;
  }
  function abNum(e) { var k = e.target.dataset.abk, a = abNow(), v = +e.target.value; if (!k || !a) return false; if (v > 0) S.canvas.ink().abSetSize(a.id, k === 'w' ? v : a.w, k === 'h' ? v : a.h, INKOPT.artboard.grow); abFresh(); return true; }
  function abCard(b) { // from the artboard's bar: the same controls on a card of their own
    var old = document.querySelector('.abcard'); if (old) { old.remove(); return; }
    var c = document.createElement('div'); c.className = 'abcard'; c.innerHTML = '<div class="abh"><b>Size and background</b><button type="button" data-x aria-label="Close">×</button></div><div>' + abParts() + '</div>'; document.body.appendChild(c);
    var r = b.getBoundingClientRect(), w = c.offsetWidth, h = c.offsetHeight, bar = b.closest('.abbar').getBoundingClientRect(), y = bar.top - h - 8; if (y < 60) y = bar.bottom + 8 + h < innerHeight ? bar.bottom + 8 : Math.max(8, innerHeight - h - 8);
    c.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px'; c.style.top = y + 'px';
    c.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    c.addEventListener('click', function (e) { var q = e.target.closest('button'); if (!q) return; if (q.hasAttribute('data-x')) return c.remove(); if (q.dataset.anyc) return colourPop(q, abTarget()); abClick(q); });
    c.addEventListener('change', abNum); c.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.dataset.abk) e.target.blur(); });
    var away = function (e) { if (!c.isConnected) return document.removeEventListener('pointerdown', away, true); if (e.target.closest && e.target.closest('.abcard, .tl-colpop, .abbar, #pop, .toast')) return; c.remove(); document.removeEventListener('pointerdown', away, true); };
    document.addEventListener('pointerdown', away, true);
  }
  // (3.52, #145) An artboard's name (its label on the page, in the Map and the exported picture's file name).
  function artboardName(a) {
    openSheet('<form><h2>Artboard name</h2><input type="text" name="abn" maxlength="60" value="' + esc(a.n || '') + '" autocomplete="off">' +
      '<div class="row"><button class="primary" type="submit">Save</button><button type="button" data-act="close">Cancel</button></div></form>', null, function (e) {
      var v = e.target.abn.value.trim(); if (v && S.canvas) S.canvas.ink().abRename(a.id, v); closeSheet();
    });
    setTimeout(function () { var i = document.querySelector('#sheet input[name=abn]'); if (i) { i.focus(); i.select(); } }, 50);
  }
  function labelsSheet(n) {
    function render() {
      var all = allLabels();
      (n.labels || []).forEach(function (l) { if (all.indexOf(l) < 0) all.push(l); });
      openSheet('<form><h2>Labels</h2><p>Labels cut across folders: a note lives in one folder but can have many labels.</p><div class="labels">' + all.map(function (l) {
        var on = n.labels.some(function (x) { return x.toLowerCase() === l.toLowerCase(); });
        return '<button type="button" data-act="toggle" data-l="' + esc(l) + '" aria-pressed="' + on + '">' + esc(l) + '</button>';
      }).join('') + '</div><input type="text" name="nl" placeholder="New label" autocapitalize="none">' +
        '<div class="row"><button class="primary" type="submit">Add</button><button type="button" data-act="close">Done</button></div></form>',
      function (act, b) {
        if (act !== 'toggle') return;
        var l = b.dataset.l, i = n.labels.findIndex(function (x) { return x.toLowerCase() === l.toLowerCase(); });
        if (i > -1) n.labels.splice(i, 1); else n.labels.push(l);
        touchNote(n); renderLabelsRow(); render();
      }, function (e) {
        var l = e.target.nl.value.replace(/[,#]/g, ' ').trim().replace(/\s+/g, ' ');
        if (!l) return;
        var existing = allLabels().filter(function (x) { return x.toLowerCase() === l.toLowerCase(); })[0];
        l = existing || l;
        if (!n.labels.some(function (x) { return x.toLowerCase() === l.toLowerCase(); })) { n.labels.push(l); touchNote(n); renderLabelsRow(); }
        render();
      });
    }
    render();
  }
  // (3.103.1, #367) Labels for several picked notes: ticked when all have it, half ticked when some do. One Undo.
  // Their dates stay as they were, as with Move and Pin.
  function labelsSheetMany(list) {
    var ids = list.map(function (n) { return n.id; }), before = {}, added = [];
    var now = function () { return ids.map(function (id) { return notes[id]; }).filter(function (n) { return n && !n.deleted; }); };
    var low = function (l) { return l.toLowerCase(); };
    var find = function (n, l) { return (n.labels || []).findIndex(function (x) { return low(x) === low(l); }); };
    var count = function (l) { return now().filter(function (n) { return find(n, l) > -1; }).length; };
    list.forEach(function (n) { before[n.id] = (n.labels || []).slice(); });
    function set(l, on) {
      added.push(l); // a label taken off every note stays listed until the sheet is closed
      now().forEach(function (n) {
        var i = find(n, l); if (on === (i > -1)) return;
        n.labels = (n.labels || []).slice();
        if (on) n.labels.push(l); else n.labels.splice(i, 1);
        touchQuiet(n);
      });
    }
    function render() {
      var all = allLabels(), total = now().length;
      now().forEach(function (n) { (n.labels || []).concat(added).forEach(function (l) { if (!all.some(function (x) { return low(x) === low(l); })) all.push(l); }); });
      openSheet('<form><h2>Labels for ' + total + ' notes</h2><p>A tick: all of them have it. A dash: only some do; tap it to give it to all.</p><div class="labels many">' + all.map(function (l) {
        var c = count(l);
        return '<button type="button" data-act="toggle" data-l="' + esc(l) + '" aria-pressed="' + (c && c === total ? 'true' : c ? 'mixed' : 'false') + '">' + esc(l) + '</button>';
      }).join('') + '</div><input type="text" name="nl" placeholder="New label" autocapitalize="none">' +
        '<div class="row"><button class="primary" type="submit">Add</button><button type="button" data-act="close">Done</button></div></form>',
      function (act, b) {
        if (act !== 'toggle') return;
        set(b.dataset.l, count(b.dataset.l) < now().length); render();
      }, function (e) {
        var l = e.target.nl.value.replace(/[,#]/g, ' ').trim().replace(/\s+/g, ' ');
        if (!l) return;
        l = all.filter(function (x) { return low(x) === low(l); })[0] || l;
        set(l, true); render();
      });
      S.sheetDone = done; // however the sheet is closed: Done, a tap outside, the back button
    }
    function done() {
      var changes = [], has = function (arr, l) { return arr.some(function (x) { return low(x) === low(l); }); };
      now().forEach(function (n) {
        var a = before[n.id], b = (n.labels || []).slice();
        var plus = b.filter(function (l) { return !has(a, l); }), minus = a.filter(function (l) { return !has(b, l); });
        if (plus.length || minus.length) changes.push({ id: n.id, a: a, b: b, plus: plus, minus: minus });
      });
      if (!changes.length) return;
      renderList();
      toast('Labels changed on ' + (changes.length === 1 ? '1 note' : changes.length + ' notes'), 'Undo', function () {
        changes.forEach(function (c) {
          var n = notes[c.id]; if (!n || n.deleted) return;
          // as before; if its labels were changed again since, only what was done here is taken back
          n.labels = JSON.stringify(n.labels) === JSON.stringify(c.b) ? c.a.slice()
            : (n.labels || []).filter(function (l) { return !has(c.plus, l); }).concat(c.minus.filter(function (l) { return !has(n.labels || [], l); }));
          touchQuiet(n);
        });
        renderList();
      }, 7000);
    }
    render();
  }

  // ---------- Coming and going ----------
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      if (S.canvas) S.canvas.flush(); saveNow(); store.settleAll(true); // (3.70, #175)
      // Phones freeze a web app soon after it goes to the background. The service worker can keep sending
      // (Android Chrome, the installed app included); where it can't, the app sends what it can before it freezes.
      sync.handoff().then(function (ok) { if (!ok) sync.run(); });
    }
    else sync.run({ pull: true });
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function (e) {
    if (e.data === 'qn-sent' && document.visibilityState === 'visible') sync.run();
  });
  window.addEventListener('pagehide', function () { if (S.canvas) S.canvas.flush(); saveNow(); store.settleAll(true); });
  window.addEventListener('online', function () { sync.run({ pull: true }); });
  window.addEventListener('offline', function () { renderStatus(); sync.run(); });
  // (3.39, #105/#106) A quick look for changes from other devices every 20 s while the app is in view (one small
  // request to Drive's change list); a full check every half hour, or with Sync now.
  setInterval(function () { if (document.visibilityState === 'visible') sync.run({ pull: true }); }, 20 * 1000);

  // ---------- Updates: only applied when you tap "Update now" ----------
  var registration = null;
  function offerUpdate() { $('updateBar').classList.remove('hidden'); }
  if (/(^|[#&])nosw\b/.test(location.hash)) window.__qnState = S; // for testing the app in a browser
  if ('serviceWorker' in navigator && !Drive.demo && !/(^|[#&])nosw\b/.test(location.hash)) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (reg) {
      registration = reg;
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate();
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () { if (nw.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(); });
      });
    }).catch(function () {});
    var reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () { if (!reloading) { reloading = true; location.reload(); } });
  }
  $('applyUpdateBtn').onclick = function () {
    if (S.canvas) S.canvas.flush();
    saveNow();
    $('applyUpdateBtn').textContent = 'Updating…';
    if (registration && registration.waiting) registration.waiting.postMessage('skipWaiting');
    else location.reload();
  };
  async function checkUpdate() {
    if (!registration) { toast(Drive.demo ? 'Updates work in the installed app, not in the demo.' : 'Updates work once the app is installed from its web address.'); return; }
    toast('Checking for update…');
    try { await registration.update(); } catch (e) {}
    setTimeout(function () {
      if (registration.waiting || registration.installing) { hideToast(); offerUpdate(); }
      else toast('You have the latest version.');
    }, 1500);
  }

  // ---------- Settings (in the Folders menu) ----------
  async function renameRootSheet() {
    if (!Drive.signedIn() || !navigator.onLine) { toast('Connect and sign in to Google first.'); return; }
    var parents = [];
    try { parents = await sync.rootParents(); } catch (e) { toast('Could not reach Drive just now.'); return; }
    var inReadables = CFG.READABLES_FOLDER_ID && parents.indexOf(CFG.READABLES_FOLDER_ID) > -1;
    openSheet('<form><h2>Main folder</h2><p>Serendipity finds this folder by a hidden mark, so renaming or moving it is safe on every device.</p>' +
      '<input id="rootName" type="text" maxlength="80" value="' + esc(sync.rootName() === 'Notes' ? 'Serendipity' : sync.rootName()) + '" autofocus>' +
      (inReadables ? '<label class="chk" style="display:flex;gap:10px;align-items:center;margin:12px 0"><input type="checkbox" id="rootOut" checked> Move it out of “Readables”, to the top of My Drive</label>' : '') +
      '<div class="row"><button class="primary" type="submit">Save</button><button type="button" data-act="close">Cancel</button></div></form>', null, async function () {
      var name = $('rootName').value.trim(), out = $('rootOut') && $('rootOut').checked;
      if (!name) return;
      try { await sync.renameRoot(name, out ? CFG.READABLES_FOLDER_ID : null); closeSheet(); toast('Main folder is now “' + name + '”' + (out ? ', at the top of My Drive' : '')); }
      catch (e) { toast('Could not change it: ' + (e.message || e)); }
    });
  }
  // The order of the tools on the rail is the user's own (Settings › Tools).
  function toolBtns() { return [].slice.call(document.querySelectorAll('#tools .tool-row > button.tool[data-tool]:not([data-tool=""])')); }
  function applyToolOrder() {
    var row = document.querySelector('#tools .tool-row'); if (!row || !PREF.toolOrder) return;
    var by = {}; toolBtns().forEach(function (b) { by[b.dataset.tool] = b; });
    var first = toolBtns()[0], at = first ? first.previousSibling : null;
    var names = PREF.toolOrder.filter(function (n) { return by[n]; }).concat(Object.keys(by).filter(function (n) { return PREF.toolOrder.indexOf(n) < 0; }));
    var ref = first;
    names.forEach(function (n) { var b = by[n]; if (b !== ref) row.insertBefore(b, ref); else ref = ref.nextElementSibling && ref.nextElementSibling.matches && ref.nextElementSibling.matches('button.tool[data-tool]:not([data-tool=""])') ? ref.nextElementSibling : ref.nextElementSibling; });
  }
  function toolLabel(b) { return (b.getAttribute('aria-label') || b.title || b.dataset.tool).split(':')[0]; }
  function toolOrderHtml() {
    return '<div class="set"><b>Tools</b><p>To change the order: hold the tool bar, let go, and choose <b>Arrange tools</b>. On the Wheel, or with \u201cThe tool, along the bar\u201d (Settings \u203a Look), hold a tool and drag it onto another.</p><button type="button" data-act="treset">Original order</button>' +
      // (3.67) the Curve tool is folded into Vector (Curve and Nodes); this brings the separate one back beside it, as before
      '<p>Curves: the Vector tool makes and edits every kind (Curve, Nodes). <b>Separate Curve tool</b> puts the old Curve tool back on the rail too.</p><button type="button" data-act="curverail" aria-pressed="' + !!PREF.curveRail + '">Separate Curve tool: ' + (PREF.curveRail ? 'On' : 'Off') + '</button></div>';
  }
  function moveTool(name, d) {
    var names = toolBtns().map(function (b) { return b.dataset.tool; }), i = names.indexOf(name), j = i + d;
    if (i < 0 || j < 0 || j >= names.length) return;
    names.splice(j, 0, names.splice(i, 1)[0]); PREF.toolOrder = names; savePref(); applyToolOrder(); if (window.QNUsage) QNUsage.layout('order');
  }
  // (3.41.2, #125) Hold a tool and drag it to a new place, in every layout: the rail, the Workspaces column, the wheel,
  // the pucks. One order for all (PREF.toolOrder); the hidden rail row keeps it, every layout is built from it.
  (function () {
    var SEL = '#tools button[data-tool]:not([data-tool=""])', D = null, swallow = false;
    function others(el) { return [].slice.call(document.querySelectorAll(SEL)).filter(function (b) { return b !== el && b.offsetParent && b.getBoundingClientRect().width > 0 && !b.classList.contains('ws-off'); }); }
    function clearMarks() { [].forEach.call(document.querySelectorAll('.qn-tdrop'), function (b) { b.classList.remove('qn-tdrop'); }); }
    function stop() { if (!D) return; clearTimeout(D.t); document.removeEventListener('touchmove', noScroll, { passive: false }); D.el.classList.remove('qn-tdrag'); D.el.style.transform = ''; clearMarks(); D = null; }
    function noScroll(e) { if (D && D.on && e.cancelable) e.preventDefault(); }
    function lift() {
      if (!D) return; D.on = true; D.el.classList.add('qn-tdrag'); try { D.el.setPointerCapture(D.id); } catch (er) {}
      document.addEventListener('touchmove', noScroll, { passive: false }); if (navigator.vibrate) { try { navigator.vibrate(12); } catch (er2) {} }
    }
    function nearest(x, y) {
      var best = null, bd = 1e9; others(D.el).forEach(function (b) { var r = b.getBoundingClientRect(), d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)); if (d < bd) { bd = d; best = b; } });
      return bd < 70 ? best : null;
    }
    document.addEventListener('pointerdown', function (e) {
      var b = e.target.closest && e.target.closest(SEL); if (!b || e.button) return; stop(); if (!MV.arr && barsP().hold !== 'tool' && mvItemAt(b)) return; // (3.97, #331) holding it moves the bar
      D = { el: b, id: e.pointerId, x: e.clientX, y: e.clientY, on: false, mouse: e.pointerType === 'mouse', to: null, t: 0 };
      if (MV.arr) lift(); else if (!D.mouse) D.t = setTimeout(lift, 380);
    }, true);
    document.addEventListener('pointermove', function (e) {
      if (!D || e.pointerId !== D.id) return;
      var dx = e.clientX - D.x, dy = e.clientY - D.y;
      if (!D.on) { if (Math.hypot(dx, dy) > 10) { if (D.mouse && Math.hypot(dx, dy) > 12) lift(); else { stop(); } } return; }
      var bi = !MV.arr && Math.hypot(dx, dy) > 8 && mvItemAt(D.el), br = bi && bi.g.getBoundingClientRect(); if (br && (e.clientX < br.left - 30 || e.clientX > br.right + 30 || e.clientY < br.top - 30 || e.clientY > br.bottom + 30)) { // (3.97, #331) pulled out of the bar: the bar comes along
        var px = D.x, py = D.y; stop(); MV.sw = Infinity; bi.g.classList.add('mv-up'); if (navigator.vibrate) try { navigator.vibrate(12); } catch (er3) {} mvStart(bi, 'move', e.pointerId, px, py)(e); return;
      }
      D.el.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(1.12)';
      var t = nearest(e.clientX, e.clientY); clearMarks(); D.to = t; if (t) t.classList.add('qn-tdrop');
    }, true);
    document.addEventListener('pointerup', function (e) {
      if (!D || e.pointerId !== D.id) return;
      if (!D.on) { stop(); return; }
      var from = D.el.dataset.tool, to = D.to && D.to.dataset.tool, still = Math.hypot(e.clientX - D.x, e.clientY - D.y) < 8, hi = still && !MV.arr && mvItemAt(D.el); swallow = true; setTimeout(function () { swallow = false; }, 450); stop();
      if (hi) { mvMenu(hi, e.clientX, e.clientY); return; }
      if (!to || to === from || still) return;
      var names = toolBtns().map(function (b) { return b.dataset.tool; }), i = names.indexOf(from), j = names.indexOf(to); if (i < 0 || j < 0) return;
      names.splice(i, 1); names.splice(i < j ? j : j, 0, from); PREF.toolOrder = names; savePref(); if (window.QNUsage) QNUsage.layout('order'); applyToolOrder(); applyLayout(); setTool(PREF.tool);
    }, true);
    document.addEventListener('pointercancel', function () { if (D && !D.on) stop(); else if (D) stop(); }, true);
    document.addEventListener('click', function (e) { if (swallow) { swallow = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    document.addEventListener('contextmenu', function (e) { if (e.target.closest && e.target.closest(SEL)) e.preventDefault(); }, true);
  })();
  // ---------- Look (3.30): skin, shade and motion ----------
  var LOOKS = [['paper', 'Paper', 'Warm paper, as before'], ['studio', 'Studio', 'Clean and crisp, a dark tool puck, one bright accent']]; // (3.31) the user kept these two
  if (PREF.skin === 'sketch' || PREF.skin === 'play') { PREF.skin = 'paper'; savePref(); }
  function applyLook() {
    var r = document.documentElement;
    if (PREF.skin && PREF.skin !== 'paper') r.dataset.skin = PREF.skin; else delete r.dataset.skin;
    if (PREF.shade && PREF.shade !== 'auto') r.dataset.shade = PREF.shade; else delete r.dataset.shade;
    r.dataset.motion = PREF.motion || 'gentle';
    var m = document.querySelector('meta[name=theme-color]:not([media])') || document.createElement('meta');
    m.name = 'theme-color'; m.content = getComputedStyle(r).getPropertyValue('--paper').trim() || '#f8f4ec';
    if (!m.parentNode) document.head.appendChild(m);
    if (S.canvas && S.canvas.redraw) S.canvas.redraw();
  }
  function lookHtml() {
    var sk = PREF.skin || 'paper', sh = PREF.shade || 'auto', mo = PREF.motion || 'gentle';
    function opt(act, v, label, on, note) { return '<button type="button" data-act="' + act + '" data-v="' + v + '" aria-pressed="' + on + '">' + (on ? '◉ ' : '○ ') + label + (note ? ' <span style="color:var(--muted);font-weight:400">· ' + note + '</span>' : '') + '</button>'; }
    function spOpt(q) { var k = q[0].split(':'), D = { how: 'words', part: 'copy', come: 'self', over: 'win', ask: 'set', col: 'space' }; return opt('space', q[0], q[1], ((PREF.space || {})[k[0]] || D[k[0]]) === k[1], q[2]); } // (3.103)
    function muOpt(q) { var k = q[0].split(':'); return opt('mapuse', q[0], q[1], muP()[k[0]] === k[1], q[2]); }
    return '<div class="set"><b>Look</b><div class="pick" style="margin:0">' + LOOKS.map(function (l) { return opt('skin', l[0], l[1], sk === l[0], l[2]); }).join('') + '</div>' +
      '<p style="margin-top:10px !important">Shade</p><div class="pick" style="margin:0">' + opt('shade', 'auto', 'Follow the phone', sh === 'auto', 'light by day, grey when the phone is dark') +
      opt('shade', 'light', 'Light', sh === 'light') + opt('shade', 'grey', 'Grey', sh === 'grey') + '</div>' +
      '<p style="margin-top:10px !important">Motion</p><div class="pick" style="margin:0">' + opt('motion', 'off', 'Off', mo === 'off', 'nothing moves') +
      opt('motion', 'gentle', 'Gentle', mo === 'gentle', 'panels ease in with a little give') + opt('motion', 'lively', 'Lively', mo === 'lively', 'pop, bounce and squish') + '</div>' +
      '<p style="margin-top:10px !important">Tool layout (fits itself to phone, tablet and computer, upright or sideways)</p><div class="pick" style="margin:0">' +
      [['rail', 'Rail', 'a column of tools at the side; tap a tool again for its card'], ['wheel', 'Wheel', 'like Concepts: tools, colours, size and opacity on one wheel; drag it anywhere; it shrinks while you draw'],
       ['pucks', 'Pucks', 'like Sketchbook: a tool bar, a size puck (drag ↕ size, ↔ opacity), a colour puck and a corner menu'], ['pen1', 'Pen first', 'almost nothing on screen: one button opens all the tools in two rings (everyday ones inside, the rest outside), then Colours and Layers'],
       ['ws', 'Workspaces', 'Write, Draw, Board, Talk or All: a row of buttons at the top, the workspace\'s tools on the left edge; one tap switches; Layers alone on the right; tap a tool again for its sub-tools in a small panel that scrolls']]
        .map(function (o) { return opt('tl', o[0], o[1], (PREF.tl || 'rail') === o[0], o[2]); }).join('') + '</div>' +
      (function (B) { // (3.97, #331)
        return '<p style="margin-top:10px !important">Hold a tool on a tool bar, then drag (hold and let go: a menu to turn the bar and arrange its tools)</p><div class="pick" style="margin:0">' + opt('bars', 'hold:bar', 'The whole bar moves', B.hold !== 'tool') + opt('bars', 'hold:tool', 'The tool, along the bar', B.hold === 'tool', 'pulled out of the bar, the whole bar comes along') + '</div>' +
          '<p style="margin-top:10px !important">Turning a bar, upright or lying</p><div class="pick" style="margin:0">' + opt('bars', 'edge:1', 'At the edges too', !!+B.edge, 'dragged to a side it stands, to the top or bottom it lies') + opt('bars', 'edge:0', 'Only from its menu', !+B.edge) + '</div>' +
          '<p style="margin-top:10px !important">Shelves beside a lying tool bar</p><div class="pick" style="margin:0">' + opt('bars', 'shelf:lie', 'Lie along it', B.shelf !== 'stand', 'the first shelf in one row') + opt('bars', 'shelf:stand', 'Stand up', B.shelf === 'stand') + '</div>' +
          '<p style="margin-top:10px !important">The short line on the bars</p><div class="pick" style="margin:0">' + opt('bars', 'line:0', 'Off', !+B.line) + opt('bars', 'line:1', 'On', !!+B.line, 'drag it to move the bar at once; holding works too') + '</div>';
      })(barsP()) +
      '<p style="margin-top:10px !important">Palette (one tap on a tool opens its sub-tools and settings; try each)</p><div class="pick" style="margin:0">' +
      [['shelves', 'Shelves', 'narrow shelves beside the tools: the most used on the first, arrows for the rest; pin, move, resize and arrange them'], ['beside', 'A · Beside the tools', 'settings in tabs under the sub-tools; ▾ folds it to the sub-tools'], ['sheet', 'B · Sheet at the bottom', 'on a phone, along the bottom within thumb reach; on a tablet as A'],
       ['bar', 'C · Slim bar', 'the sub-tools in a bar; each group of settings pops up from its button'], ['off', 'As before', 'a small quick panel; tap the tool again for its card']]
        .map(function (o) { return opt('pal', o[0], o[1], (PREF.palLay || 'shelves') === o[0], o[2]); }).join('') + '</div>' +
      '<p style="margin-top:10px !important">Open notes (at the top of a note)</p><div class="pick" style="margin:0">' +
        opt('tablay', 'list', 'List', tabLay() === 'list', 'the number after the back arrow opens it; look, pin, close, reopen') + opt('tablay', 'strip', 'Strip of tabs', tabLay() === 'strip', 'a small pill; its number shows the tabs, \u2303 hides them') + '</div>' + // (3.81, #292)
      '<p style="margin-top:10px !important">Folder names (the tiles above your notes)</p><div class="pick" style="margin:0">' +
        [['top', 'Icon on top', 'the whole name under the icon'], ['two', 'Two across', 'wider tiles'], ['fit', 'As wide as the name', 'each tile fits its own name'], ['old', 'As before', 'long names are cut']]
          .map(function (o) { return opt('folders', o[0], o[1], (PREF.folderLook || 'top') === o[0], o[2]); }).join('') + '</div>' + // (3.94.1, #335)
      '<p style="margin-top:10px !important">Names on the page: which ones show (also in the zoom menu)</p><div class="pick" style="margin:0">' + NM_SHOW.map(function (o) { return opt('names', 'show:' + o[0], o[1], nmP().show === o[0], o[2]); }).join('') + '</div>' +
      '<p style="margin-top:10px !important">Names when zoomed out</p><div class="pick" style="margin:0">' + NM_FAR.map(function (o) { return opt('names', 'far:' + o[0], o[1], nmP().far === o[0], o[2]); }).join('') + '</div>' + // (3.98, #342)
      '<p style="margin-top:10px !important">Map: what a tap and a pull do</p><div class="pick" style="margin:0">' +
        [['way:look', 'Look first', 'a tap moves the frame, the page waits; tap the frame to go there'], ['way:drag', 'Drag', 'pull the frame and the page moves along; a tap does nothing'], ['way:tap', 'Tap', 'a tap goes there at once; a pull only moves the map'], ['way:both', 'Both', 'as before: tap to go there, or pull the frame']].map(muOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">Map: where its switch is</p><div class="pick" style="margin:0">' + [['sw:head', 'In the top bar', 'one button, it opens a list'], ['sw:row', 'A row under the map', 'all four in sight']].map(muOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">Map, Look first: while the frame waits</p><div class="pick" style="margin:0">' + [['fr:ghost', 'Two frames', 'a dashed line shows where the screen is'], ['fr:one', 'One frame', 'only the new place']].map(muOpt).join('') + '</div>' + // (3.99, #343)
      '<p style="margin-top:10px !important">Linked duplicates: how you make one</p><div class="pick" style="margin:0">' +
        opt('twin', 'make:own', 'Its own button', (PREF.twin || {}).make !== 'ask', 'beside Duplicate') + opt('twin', 'make:ask', 'Duplicate asks', (PREF.twin || {}).make === 'ask', 'Plain or Linked, each time') + '</div>' +
      '<p style="margin-top:10px !important">Linked duplicates: the mark on the page</p><div class="pick" style="margin:0">' +
        opt('twin', 'mark:on', 'Always', (PREF.twin || {}).mark !== 'pick', 'a small mark at the corner; tap it to see the places') + opt('twin', 'mark:pick', 'When picked', (PREF.twin || {}).mark === 'pick') + '</div>' + // (3.101, #362)
      '<p style="margin-top:10px !important">The space: how it stands (the Space button beside Map)</p><div class="pick" style="margin:0">' +
        opt('space', 'win', 'Window', (PREF.space || {}).way !== 'drw', 'lies over the note; move it by its top, size it at the corner') + opt('space', 'drw', 'Drawer', (PREF.space || {}).way === 'drw', 'in Nest it pushes the note aside; pull its edge') + '</div>' + // (3.102, #361)
      '<p style="margin-top:10px !important">The space: picking a part of a card in Nest</p><div class="pick" style="margin:0">' + [['how:words', 'Words in the text', 'while typing, pick words; Space is in the small menu'], ['how:ticks', 'Tick lines', 'a button on the card in hand, beside To the space']].map(spOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">The space: what a part is there</p><div class="pick" style="margin:0">' + [['part:copy', 'The words, with the way back', 'a new card with exactly these words'], ['part:live', 'A live part', 'the same card showing only these lines; change it in one place and both change']].map(spOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">The space: in other notes</p><div class="pick" style="margin:0">' + [['come:self', 'It comes along', 'the one you used last is out in every note, until you put it away'], ['come:pin', 'Only when pinned', 'a pin at its top takes it along']].map(spOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">The space: what it looks like there</p><div class="pick" style="margin:0">' + [['over:win', 'The window', 'its cards as you arranged them'], ['over:row', 'A slim row', 'its cards in a line at the bottom; pull one up to take it out'], ['over:strip', 'Only a strip', 'at the bottom: what waits, and Go there']].map(spOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">The space: what is put down</p><div class="pick" style="margin:0">' + [['ask:set', 'Chosen in the space', 'plain copy, with the way back, or a live card; it stays so'], ['ask:ask', 'It asks each time', 'the same three']].map(spOpt).join('') + '</div>' +
      '<p style="margin-top:10px !important">Collect</p><div class="pick" style="margin:0">' + [['col:space', 'Into the space', 'All in one card is in its \u2022\u2022\u2022'], ['col:bar', 'Its own bar, as before', 'it counts the passages, then Make card']].map(spOpt).join('') + '</div>' + // (3.103, 3.104)
      '<p style="margin-top:10px !important">Tables: where their buttons are</p><div class="pick" style="margin:0">' +
        opt('tabway', 'on', 'On the table', (PREF.tabWay || 'on') === 'on', 'strips above the columns and beside the rows; the table button opens the card as well') + opt('tabway', 'card', 'Only in a card', PREF.tabWay === 'card', 'from the table button in the formatting bar') + '</div>' + // (3.95, #315)
      '<p style="margin-top:10px !important">The \u00d7 that closes a note (Back keeps it among the open notes)</p><div class="pick" style="margin:0">' +
        opt('notex', 'left', 'After the open notes button', PREF.noteX !== 'right') + opt('notex', 'right', 'At the far right', PREF.noteX === 'right') + '</div>' + // (3.93.2, #312)
      (function (L) { // (3.84) Lineage
        return '<p style="margin-top:10px !important">Nest: how it looks</p><div class="pick" style="margin:0">' + opt('linlook', 'cards', 'Cards', L.look !== 'line' && L.look !== 'mid', 'the cards of one level; on a tablet three columns') + opt('linlook', 'line', 'Lineage', L.look === 'line', 'a column for each level; tap a card and what is under it comes beside it') + opt('linlook', 'mid', 'Middle', L.look === 'mid', 'one wide column, the other levels small beside it') + '</div>' + // (3.89, #303; 3.96, #327)
          (L.look === 'mid' ? '<p style="margin-top:10px !important">Nest, Middle: widths (set them at the Nest button \u203a Widths, focus, stop, faint)</p><div class="pick" style="margin:0">' + opt('linmw', 'one', 'One slider', L.mw !== 'each', 'for the main column; one level at each side') + opt('linmw', 'each', 'Each level', L.mw === 'each', 'how many levels, and the share of each') + '</div>' : '') +
          (L.look === 'mid' || L.look === 'line' ? '<p style="margin-top:10px !important">Nest, Lineage and Middle: at the last card of a group</p><div class="pick" style="margin:0">' + opt('linstop', '0', 'Scroll on', !+L.stop) + opt('linstop', '1', 'Stop', !!+L.stop, 'a further pull goes on to the next group') + '</div>' : '') + // (3.96, #326)
          (L.look === 'line' ? '<p style="margin-top:10px !important">Nest, Lineage: columns on the phone</p><div class="pick" style="margin:0">' + opt('lincols', '1', 'One wide', L.cols === '1', 'the next one shows at the edge; swipe sideways') + opt('lincols', '2', 'Two at once', L.cols !== '1', 'a card and what is under it') + '</div>' +
            '' : '') + (L.look === 'line' || L.look === 'mid' ? '<p style="margin-top:10px !important">Nest, Lineage and Middle: when the other columns move</p><div class="pick" style="margin:0">' + opt('linfollow', 'tap', 'When I tap', L.follow !== 'scroll') + opt('linfollow', 'scroll', 'As I scroll', L.follow === 'scroll', 'the card that comes to the line is in hand') + '</div>' : '') +
          '<p style="margin-top:10px !important">Nest on the phone: its bar, with back, forward and the parents</p><div class="pick" style="margin:0">' + opt('linnav', 'top', 'On top', L.nav !== 'low') + opt('linnav', 'low', 'By the thumb', L.nav === 'low', 'above the buttons at the bottom') + '</div>' +
          '<p style="margin-top:10px !important">Nest: back, forward and the cards you opened</p><div class="pick" style="margin:0">' + opt('linhn', 'right', 'At the right of its bar', L.hn !== 'left' && L.hn !== 'thumb') + opt('linhn', 'left', 'At the left of its bar', L.hn === 'left') + opt('linhn', 'thumb', 'By the thumb', L.hn === 'thumb', 'a small bar: hold it to move it, or to stand it up') + '</div>' + // (3.100, #360)
          '<p style="margin-top:10px !important">Nest: how many lines a long card shows (a tap opens it; a double tap on empty space makes all short again)</p><div class="pick" style="margin:0">' + [4, 6, 8, 12, 16, 24].concat([4, 6, 8, 12, 16, 24, 0, '0', undefined].indexOf(L.lines) < 0 ? [L.lines] : []).sort(function (a, b) { return a - b; }).map(function (n) { return opt('linlines', String(n), n + ' lines', (L.lines === undefined ? 8 : +L.lines) === n); }).join('') + opt('linlines', '0', 'Whole', L.lines === 0) + '</div>' + // (3.93, #324)
          '<p style="margin-top:10px !important">Nest: a card\u2019s settings (the button beside its \u2022\u2022\u2022) open</p><div class="pick" style="margin:0">' + opt('linset', 'row', 'By the card', L.set !== 'side', 'a row under it; it stays when the card is scrolled away') + opt('linset', 'side', 'At the side', L.set === 'side', 'everything in one panel; the cards make room') + '</div>' + // (3.92, #305, #307)
          '<p style="margin-top:10px !important">Nest: adding a card under another</p><div class="pick" style="margin:0">' +
          opt('linask', 'ask', 'Ask every time', L.ask !== 'def', 'Inside or Linked, and the kind of card') + opt('linask', 'def', 'Use my default, hold to ask', L.ask === 'def', 'a tap makes the last kind you used, a hold opens the choice; a card dropped on another moves there at once') + '</div>' +
          (L.ask === 'def' ? '<p style="margin-top:10px !important">Nest: my default</p><div class="pick" style="margin:0">' + opt('linhow', 'in', 'Inside', L.how !== 'ln', 'on the card') + opt('linhow', 'ln', 'Linked', L.how === 'ln', 'beside it, with a connector') + '</div>' : '');
      })(PREF.lineage || {}) +
      '<p style="margin-top:10px !important">Full screen on this device (hides the phone\u2019s own top bar with the clock and battery too; a swipe in from the edge shows it for a moment)</p><div class="pick" style="margin:0">' +
        opt('fs', 'on', 'On', fsOn(), 'entered at your first tap after opening') + opt('fs', 'off', 'Off', !fsOn(), '') + '</div>' + // (3.76, item 9)
      '<p style="margin-top:10px !important">Android\u2019s own text menu (trial: Serendipity\u2019s own menu shows when you pick words; tell us whether Android\u2019s still shows beside it)</p><div class="pick" style="margin:0">' +
        opt('osmenu', 'hide', 'Try to hide it', osMenuHide(), 'ours only') + opt('osmenu', 'show', 'Show it', !osMenuHide(), 'both menus') + '</div>' + // (3.76, item 8)
      '<p style="margin-top:10px !important">Move a tool bar by holding it, then dragging; move a card by the short line on its top. Drag the mark at the bottom corner to resize it. Kept for each layout, upright and sideways, on this device.</p><button type="button" data-act="mvreset">Reset positions</button>' +
      ((PREF.tl || 'rail') === 'pen1' ? '<p style="margin-top:10px !important">Rings (Pen first; try each and send feedback)</p><div class="pick" style="margin:0">' +
        opt('rings', 'full', 'A · Full rings', (PREF.rings || 'full') === 'full', 'everyday tools inside, every other tool outside, settings in the middle') +
        opt('rings', 'arcs', 'B · Arcs from the button', PREF.rings === 'arcs', 'the same two rings as quarter arcs, fanning out from the button') +
        opt('rings', 'opts', 'C · Tools and their options', PREF.rings === 'opts', 'every tool inside; the tool in use\'s options (kinds, colours, modes) outside') + '</div>' : '') + '</div>';
  }
  applyLook();
  applyTextDefault();
  // (3.76, item 9) Settings › Look › Full screen, kept on each device: on by itself on an Android tablet (the Tab S6 Lite),
  // off elsewhere. A browser only goes full screen from a tap, so it is entered at the first tap after opening, and again
  // at the next tap if Android's Back or a swipe has left it.
  function fsOn() { return PREF.fs ? PREF.fs === 'on' : /Android/i.test(navigator.userAgent) && Math.min(screen.width, screen.height) >= 600; }
  function fsApply() {
    var d = document, el = d.documentElement, inFs = d.fullscreenElement || d.webkitFullscreenElement;
    try {
      if (fsOn() && !inFs) { var rq = el.requestFullscreen || el.webkitRequestFullscreen; if (rq) { var pr = rq.call(el, { navigationUI: 'hide' }); if (pr && pr.catch) pr.catch(function () {}); } }
      else if (!fsOn() && inFs) { var ex = d.exitFullscreen || d.webkitExitFullscreen; if (ex) { var p2 = ex.call(d); if (p2 && p2.catch) p2.catch(function () {}); } }
    } catch (e) {}
  }
  ['pointerup', 'click'].forEach(function (ty) { document.addEventListener(ty, function () { var ua = navigator.userActivation; if (fsOn() && !(document.fullscreenElement || document.webkitFullscreenElement) && (!ua || ua.isActive)) fsApply(); }, true); });
  // (3.62, #242) Settings › Usage: the switch, what is kept (and what never is), the summary, Send summary now, Delete.
  function usageSheet() {
    var U = window.QNUsage; if (!U) return;
    var on = U.enabled(), pv = U.privacy();
    openSheet('<h2>Usage</h2><p>Serendipity keeps counts about how it is used, on this device, so its design can follow how you really work. It is <b>' + (on ? 'on' : 'off') + '</b>.</p>' +
      '<div class="set"><button type="button" data-act="u-toggle">' + (on ? 'Turn it off' : 'Turn it on') + '</button></div>' +
      '<div class="set"><b>What is kept</b>' + pv.kept.map(function (x) { return '<p>· ' + esc(x) + '</p>'; }).join('') + '</div>' +
      '<div class="set"><b>Never kept</b><p>' + esc(pv.never[0]) + '</p><p>' + esc(pv.where) + '</p></div>' +
      '<p class="usnow" aria-live="polite">Counting…</p>' +
      '<div class="row"><button type="button" data-act="u-view">Show the summary</button> <button type="button" data-act="u-send">Send summary now</button> <button type="button" data-act="u-clear">Delete what is kept</button> <button type="button" data-act="close">Close</button></div>',
      function (act, b) {
        if (act === 'usage') return usageSheet();
        if (act === 'u-toggle') { PREF.usage = !U.enabled(); savePref(); U.sync(); return usageSheet(); }
        if (act === 'u-view') { U.text().then(function (t) { openSheet('<h2>Usage summary</h2><pre class="usum">' + esc(t) + '</pre><p class="usnow">This is exactly what Send summary now sends, and what a short part of goes with each feedback report.</p><div class="row"><button type="button" data-act="usage">Back</button> <button type="button" data-act="close">Close</button></div>', function (a2) { if (a2 === 'usage') usageSheet(); }); }); return; }
        if (act === 'u-send') {
          if (!navigator.onLine) { toast('You are offline. Try again when you are online.'); return; }
          b.disabled = true; U.text().then(function (t) { return QNBug.sendUsage(t); }).then(function () { toast('Summary sent to the developer.', null, null, 4000); })
            .catch(function (e) { toast(e && e.code === 'no_server' ? 'Sending isn’t set up here (the demo, or no developer inbox).' : 'Couldn’t send it: ' + ((e && e.message) || e)); }).then(function () { b.disabled = false; });
          return;
        }
        if (act === 'u-clear') { if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again to delete it all'; return; } U.clear().then(function () { toast('Deleted.'); usageSheet(); }); }
      });
    U.stats().then(function (x) {
      var el = $('sheet') && $('sheet').querySelector('.usnow'); if (!el || el.textContent !== 'Counting…') return;
      el.textContent = 'Kept now: ' + x.days + (x.days === 1 ? ' day' : ' days') + ' of summaries, ' + x.events + ' recent events, about ' + Math.max(1, Math.round(x.bytes / 1024)) + ' KB.';
    });
  }
  function settingsSheet() {
    var st = sync.status(), h = health(st), who = Drive.account ? Drive.account() : '';
    var signin = Drive.demo ? 'Demo mode: a pretend Drive that resets when the page reloads.' :
      !Drive.signedIn() ? 'Not signed in. Notes are kept on this phone until you sign in.' :
      Drive.lasting && Drive.lasting() ? 'Signed in' + (who ? ' as ' + who : '') + '. You stay signed in on this phone.' :
      'Signed in' + (who ? ' as ' + who : '') + ' for about an hour at a time' + (Drive.persistent ? '. Sign in once more to stay signed in.' : '.');
    openSheet('<div class="sethead"><div class="sh-t"><h2>Settings</h2><button type="button" class="sh-x" data-act="close" aria-label="Close settings" title="Close">✕</button></div><div class="setnav" role="group" aria-label="Parts of Settings"></div></div>' + // (3.77, #277)
      '<div class="set"><b>Google account</b><p>' + esc(signin) + '</p>' +
        (!Drive.demo && (!Drive.signedIn() || (Drive.persistent && !Drive.lasting())) ? '<button class="primary" type="button" data-act="signin">Sign in with Google</button>' : '') + '</div>' +
      '<div class="set"><b>Sync</b><p>' + esc(h.text) + '</p><button type="button" data-act="sync">Sync now</button></div>' +
      '<div class="set"><b>Folders</b><p>Default folder: <b style="display:inline;font-weight:500">' + esc(defaultFolder() ? folderName(defaultFolder()) : 'Inbox') + '</b>. New notes go here unless you are inside another folder.</p>' +
        '<button type="button" data-act="pickdefault">Choose default folder</button>' +
        '<p style="margin-top:12px !important">Main folder in Drive: <b style="display:inline;font-weight:500">' + esc(sync.rootName()) + '</b> (your notes, and your pen tips, lines and patterns in its hidden .serendipity folder).</p>' +
        (Drive.demo ? '' : '<button type="button" data-act="renameroot">Rename or move the main folder</button>') +
        '<p style="margin-top:12px !important">When the app opens, show:</p><div class="pick" style="margin:0">' +
        [['all', 'All notes'], ['default', 'The default folder'], ['last', 'The folder I was last in'], ['lastnote', 'The folder of the note I last edited']].map(function (o) {
          return '<button type="button" data-act="start" data-v="' + o[0] + '" aria-pressed="' + ((PREF.start || 'all') === o[0]) + '">' + (((PREF.start || 'all') === o[0]) ? '◉ ' : '○ ') + o[1] + '</button>';
        }).join('') + '</div><p style="margin-top:8px !important">Rename, move or delete a folder from its ••• in the side menu.</p></div>' +
      '<div class="set"><b>Voice notes</b><p>' + esc(vUseLine(vOpt().eng)) + '</p><button type="button" data-act="voiceset">Engine, keys, usage and how cards are made</button></div>' +
      lookHtml() + toolOrderHtml() + fontsHtml() +
      penSet() +
      '<div class="set"><b>Tool names</b><p>Hold a pen or mouse over a tool and its name shows. Some tablets do not send the pen’s hover to the browser, so on a touch screen tapping a tool also shows its name beside it for a moment.</p>' +
        '<button type="button" data-act="tapnames">' + (window.tapNamesOn() ? 'Turn off the name on tap' : 'Show the name when I tap a tool') + '</button></div>' +
      '<div class="set"><b>Usage</b><p>Counts about how the app is used (which tools, how long, where things go wrong; never what you write or draw), kept on this device so its design can improve. ' + (window.QNUsage && QNUsage.enabled() ? 'It is on.' : 'It is off.') + '</p>' +
        '<button type="button" data-act="usage">What is kept, the switch, Send summary now</button></div>' +
      '<div class="set"><b>Smoothness</b><p>A small meter at the top of the screen: how many pictures a second the screen gets (60 is smooth) and the longest wait in the last few seconds. Its numbers also go with feedback, so slowness can be fixed from real figures.</p>' +
        '<button type="button" data-act="meter">' + (PREF.meter ? 'Hide the smoothness meter' : 'Show the smoothness meter') + '</button>' +
        '<p style="margin-top:12px !important">Move a busy page as a picture (smoother panning and zooming; lines can look a little soft while moving):</p><div class="pick" style="margin:0">' +
        [['auto', 'Automatic (when this device draws with its graphics chip)'], ['on', 'Always'], ['off', 'Never']].map(function (o) { var on = (PREF.pic || 'auto') === o[0]; return '<button type="button" data-act="pic" data-v="' + o[0] + '" aria-pressed="' + on + '">' + (on ? '◉ ' : '○ ') + o[1] + '</button>'; }).join('') + '</div>' +
        '<p style="margin-top:12px !important">When drawing gets slow, turn the app\'s own movement off by itself:</p><div class="pick" style="margin:0">' +
        [[true, 'Yes, smoothness first'], [false, 'No, keep the movement']].map(function (o) { var on = (PREF.smoothFirst !== false) === o[0]; return '<button type="button" data-act="smoothfirst" data-v="' + o[0] + '" aria-pressed="' + on + '">' + (on ? '◉ ' : '○ ') + o[1] + '</button>'; }).join('') + '</div></div>' +
      '<div class="set"><b>Copy notes in</b><p>A one-time copy from another app. Not a sync: the other app stays as it is.</p>' +
        '<button type="button" data-act="keep">From Google Keep</button> <button type="button" data-act="notion">From Notion</button> <button type="button" data-act="vault">From Obsidian</button></div>' +
      '<div class="set"><b>Feedback button</b><p>The small round button in the top bar. Touching it takes a picture of the app; draw on it, write notes on it, and tap the button again to send. It goes to the developer, with the picture and app details; replies show up here.</p>' +
        '<button type="button" data-act="bugbtn">' + (PREF.bugBtn !== false ? 'Hide the feedback button' : 'Show the feedback button') + '</button> <button type="button" data-act="bugnow">Send feedback now</button> <button type="button" data-act="fbinbox">Your feedback and replies</button></div>' +
      '<div class="set"><b>About</b><p>Serendipity ' + esc(CFG.VERSION) + '. Notes are Markdown files in your Google Drive › ' + esc(sync.rootName()) + ', readable by any notes app. Serendipity can only see the files it makes.</p>' +
        '<button type="button" data-act="update">Check for update</button> <button type="button" data-act="whatsnew">What’s new</button></div>' +
      (Drive.demo ? '<div class="set"><b>Demo tools</b><p>Try the offline queue and the changed-elsewhere warning.</p>' +
        '<button type="button" data-act="demoOffline">' + (Drive.isOffline() ? 'Back online' : 'Pretend offline') + '</button> <button type="button" data-act="demoElsewhere">Pretend the laptop edited the last note</button></div>' : '') +
      '<div class="row"><button type="button" data-act="close">Close</button></div>',
    function (act, b) {
      if (act === 'tup' || act === 'tdown') { moveTool(b.dataset.v, act === 'tup' ? -1 : 1); var sc = $('sheet'); var y = sc ? sc.scrollTop : 0; settingsSheet(); sc = $('sheet'); if (sc) sc.scrollTop = y; return; }
      if (act === 'addfont') { fontInput.click(); return; }
      if (act === 'voiceset') { closeSheet(); vSettings(); return; }
      if (act === 'penset') { PREF[b.dataset.key] = b.dataset.v; savePref(); var sc2 = $('sheet'), y2 = sc2 ? sc2.scrollTop : 0; settingsSheet(); sc2 = $('sheet'); if (sc2) sc2.scrollTop = y2; return; }
      if (act === 'smoothfirst') { PREF.smoothFirst = b.dataset.v === 'true'; savePref(); var sc1 = $('sheet'), y1 = sc1 ? sc1.scrollTop : 0; settingsSheet(); sc1 = $('sheet'); if (sc1) sc1.scrollTop = y1; return; }
      if (act === 'pic') { PREF.pic = b.dataset.v; savePref(); applyPicture(); var sc0 = $('sheet'), y0 = sc0 ? sc0.scrollTop : 0; settingsSheet(); sc0 = $('sheet'); if (sc0) sc0.scrollTop = y0; return; }
      if (act === 'meter') { PREF.meter = !PREF.meter; savePref(); Meter.show(PREF.meter); b.textContent = PREF.meter ? 'Hide the smoothness meter' : 'Show the smoothness meter'; return; }
      if (act === 'deffont' || act === 'defsize') {
        if (act === 'deffont') PREF.defFont = b.dataset.v || ''; else PREF.defSize = +b.dataset.v;
        savePref(); applyTextDefault(); var sc2 = $('sheet'), y2 = sc2 ? sc2.scrollTop : 0; settingsSheet(); sc2 = $('sheet'); if (sc2) sc2.scrollTop = y2; return;
      }
      if (act === 'mvreset') { mvReset(); toast('Bars and cards are back where they start (this layout).', null, null, 2500); return; }
      if (act === 'treset') { delete PREF.toolOrder; savePref(); location.reload(); return; }
      if (act === 'curverail') { PREF.curveRail = !PREF.curveRail; if (!PREF.curveRail && PREF.tool === 'curve') { PREF.tool = 'vector'; INKOPT.vector.m = 'curve'; } savePref(); applyLayout(); b.setAttribute('aria-pressed', !!PREF.curveRail); b.textContent = 'Separate Curve tool: ' + (PREF.curveRail ? 'On' : 'Off'); return; }
      if (act === 'start') { PREF.start = b.dataset.v; savePref(); settingsSheet(); return; }
      if (act === 'skin' || act === 'shade' || act === 'motion') { PREF[act] = b.dataset.v; savePref(); applyLook(); settingsSheet(); return; }
      if (act === 'rings') { PREF.rings = b.dataset.v; savePref(); settingsSheet(); return; }
      if (act === 'osmenu') { PREF.osMenu = b.dataset.v; savePref(); settingsSheet(); return; } // (3.76, item 8)
      if (act === 'mapuse') { var mv = b.dataset.v.split(':'); PREF.mapUse = muP(); PREF.mapUse[mv[0]] = mv[1]; savePref(); if (S.canvas) S.canvas.viewOps.mapUse(); var s99 = $('sheet'), y99 = s99 ? s99.scrollTop : 0; settingsSheet(); s99 = $('sheet'); if (s99) s99.scrollTop = y99; return; } // (3.99, #343)
      if (act === 'names') { var nv = b.dataset.v.split(':'); nmSet(nv[0], nv[1]); var s98 = $('sheet'), y98 = s98 ? s98.scrollTop : 0; settingsSheet(); s98 = $('sheet'); if (s98) s98.scrollTop = y98; return; } // (3.98, #342)
      if (act === 'tabway') { PREF.tabWay = b.dataset.v; savePref(); var st7 = $('sheet'), yt7 = st7 ? st7.scrollTop : 0; settingsSheet(); st7 = $('sheet'); if (st7) st7.scrollTop = yt7; return; } // (3.95, #315)
      if (act === 'folders') { PREF.folderLook = b.dataset.v; savePref(); folderLook(); var sf = $('sheet'), yf = sf ? sf.scrollTop : 0; settingsSheet(); sf = $('sheet'); if (sf) sf.scrollTop = yf; return; } // (3.94.1, #335)
      if (act === 'bars') { var bv = b.dataset.v.split(':'), bo = {}; bo[bv[0]] = /^\d$/.test(bv[1]) ? +bv[1] : bv[1]; barsP(bo); mvAfter(); var sb = $('sheet'), yb = sb ? sb.scrollTop : 0; settingsSheet(); sb = $('sheet'); if (sb) sb.scrollTop = yb; return; } // (3.97, #331)
      if (act === 'space') { var sv = String(b.dataset.v).split(':'), so = {}; if (sv[1]) so[sv[0]] = sv[1]; else so.way = sv[0]; PREF.space = Object.assign(PREF.space || {}, so); savePref(); if (S.canvas) S.canvas.viewOps.space(); var s02 = $('sheet'), y02 = s02 ? s02.scrollTop : 0; settingsSheet(); s02 = $('sheet'); if (s02) s02.scrollTop = y02; return; } // (3.102, #361)
      if (act === 'twin') { var tw = b.dataset.v.split(':'); PREF.twin = PREF.twin || {}; PREF.twin[tw[0]] = tw[1]; savePref(); if (S.canvas) S.canvas.relayout(); settingsSheet(); return; } // (3.101, #362)
      if (act === 'notex') { PREF.noteX = b.dataset.v; savePref(); xPlace(); renderTabs(); settingsSheet(); return; } // (3.93.2, #312)
      if (act === 'tablay') { PREF.tabLay = b.dataset.v; savePref(); renderTabs(); if (S.canvas && S.canvas.relayout) S.canvas.relayout(); settingsSheet(); return; } // (3.81, #292)
      if (act === 'linlook' || act === 'lincols' || act === 'linfollow' || act === 'linnav' || act === 'linmw' || act === 'linstop' || act === 'linset' || act === 'linlines' || act === 'linask' || act === 'linhow' || act === 'linhn') { PREF.lineage = PREF.lineage || {}; if (act === 'linlines' && b.dataset.v === '0' && PREF.lineage.lines) PREF.lineage.lines0 = PREF.lineage.lines; PREF.lineage[act.slice(3)] = act === 'linlines' || act === 'linstop' ? +b.dataset.v : b.dataset.v; savePref(); if (S.canvas && S.canvas.linRedraw) S.canvas.linRedraw(); settingsSheet(); return; } // (3.84)
      if (act === 'fs') { PREF.fs = b.dataset.v; savePref(); fsApply(); settingsSheet(); return; } // (3.76, item 9)
      if (act === 'pal') { PREF.palLay = b.dataset.v; S.palPop = false; savePref(); if (S.view === 'note') { showOpts(false); setTool(PREF.tool); updatePenQuick(); } settingsSheet(); return; } // (3.75, #282)
      if (act === 'tl') { PREF.tl = b.dataset.v; savePref(); applyLayout(); settingsSheet(); toast({ rail: 'Rail: tap a tool again for its settings.', wheel: 'Wheel: tap the middle for settings; drag the ring to move it; it shrinks to a dot while you draw.', pucks: 'Pucks: drag the left puck up/down for size, sideways for opacity; the right one is colour.', pen1: 'Pen first: tap the tool button for all the tools. Settings › Tool layout › Rings has three kinds to try.', ws: 'Workspaces: tap Write, Draw, Board, Talk or All on the left edge. Tap a tool again for its sub-tools.' }[PREF.tl], null, null, 5000); return; }
      if (act === 'pickdefault') return pickFolder('Default folder', defaultFolder() || sync.inbox(), function (id) {
        PREF.defaultFolder = id === sync.inbox() ? '' : id; savePref(); settingsSheet();
      });
      if (act === 'whatsnew') { closeSheet(); return whatsNew(true); }
      if (act === 'renameroot') return renameRootSheet();
      if (act === 'usage') { usageSheet(); return; }
      if (act === 'tapnames') { PREF.tapNames = !window.tapNamesOn(); savePref(); var sc3 = $('sheet'), y3 = sc3 ? sc3.scrollTop : 0; settingsSheet(); sc3 = $('sheet'); if (sc3) sc3.scrollTop = y3; return; }
      if (act === 'bugbtn') { PREF.bugBtn = PREF.bugBtn === false; savePref(); if (window.QNBug) QNBug.show(PREF.bugBtn); settingsSheet(); return; }
      if (act === 'fbinbox') { if (S.repliesSheet) S.repliesSheet(); return; }
      if (act === 'bugnow') { closeSheet(); if (window.QNBug) setTimeout(function () { QNBug.open(); }, 350); return; }
      if (act === 'signin') healthAction('signin');
      if (act === 'sync') { sync.run({ pull: true, full: true }); closeSheet(); }
      if (act === 'keep') location.href = 'import.html';
      if (act === 'notion') location.href = 'notion.html';
      if (act === 'vault') location.href = 'vault.html';
      if (act === 'update') { closeSheet(); checkUpdate(); }
      if (act === 'demoOffline') { Drive.setOffline(!Drive.isOffline()); sync.run({ pull: true }); settingsSheet(); }
      if (act === 'demoElsewhere') {
        closeSheet();
        var n = S.lastOpened && notes[S.lastOpened];
        if (!n || !n.fileId) { toast('Open a note that is already in Drive first.'); return; }
        Drive.editElsewhere(n.fileId);
        toast('“' + (n.title || 'That note') + '” was changed on the pretend laptop. Edit it here before syncing to see the warning.', null, null, 7000);
      }
    });
    setNav();
  }
  // (3.77, #277) The row of names at the top of Settings: made from its parts; a tap goes to one, and the part in view is marked.
  var SET_N = { 'Google account': 'Account', 'Voice notes': 'Voice', 'Pen tablet, pen buttons and keyboard': 'Pen and keys', 'Tool names': 'Names', 'Copy notes in': 'Copy in', 'Feedback button': 'Feedback', 'Demo tools': 'Demo' };
  function setNav() {
    var sh = $('sheet'), nav = sh.querySelector('.setnav'), hd = sh.querySelector('.sethead'), sets = [].filter.call(sh.querySelectorAll('.set'), function (e) { return e.querySelector('b'); }), raf = 0, hold = 0;
    nav.innerHTML = sets.map(function (e, i) { var t = e.querySelector('b').textContent; return '<button type="button" data-go="' + i + '" aria-pressed="false">' + esc(SET_N[t] || t) + '</button>'; }).join('');
    function mark(i) {
      var on = nav.querySelector('[aria-pressed=true]'), b = nav.children[i]; if (!b || on === b) return;
      if (on) on.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-pressed', 'true');
      nav.scrollLeft = b.offsetLeft - nav.offsetLeft - (nav.clientWidth - b.offsetWidth) / 2;
    }
    function look() {
      raf = 0; if (!nav.isConnected || Date.now() < hold) return;
      var y = hd.getBoundingClientRect().bottom + 24, k = 0; sets.forEach(function (e, i) { if (e.getBoundingClientRect().top <= y) k = i; });
      if (sh.scrollTop + sh.clientHeight >= sh.scrollHeight - 4) k = sets.length - 1;
      mark(k);
    }
    nav.onclick = function (e) {
      var b = e.target.closest('[data-go]'); if (!b) return;
      var i = +b.dataset.go; hold = Date.now() + 250; mark(i); // the last parts can't reach the top: the one you tapped stays marked
      sh.scrollTop += sets[i].getBoundingClientRect().top - hd.getBoundingClientRect().bottom;
    };
    sh.onscroll = function () { if (!nav.isConnected) { sh.onscroll = null; return; } if (!raf) raf = requestAnimationFrame(look); };
    look();
  }
  $('settingsBtn').onclick = function () { closeDrawer(); setTimeout(settingsSheet, 250); };
  Drive.beforeLeave = function () { if (S.canvas) S.canvas.flush(); saveNow(); };

  // ---------- Nest: a card's own settings (3.90, #299) ----------
  // The row of the card in hand. On its left what this kind of card has, right of the line what every card has; the arrow opens
  // all settings. canvas.js puts it in its place (`lnRowPut`) and does the changes (`S.canvas.linSet`); this is only what it shows.
  // A new setting: a button in CRB, its kinds in CRK, its lines in crPart, what it does in `linSet`.
  // On the device: PREF.linRow { kind: [buttons in the row, in order] }, only for kinds he arranged himself.
  var CRI = {
    al: '<path d="M4 6h16M7 10.500h10M4 15h16M7 19.500h10"/>', let: '<path d="M3 19L8 6l5 13M4.800 15h6.400"/><path d="M15 19l3-8 3 8M16 16.500h4"/>', kind: '<rect x="3" y="3" width="12" height="12" rx="1.500"/><path d="M9 15v4a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-4"/>',
    copy: '<path d="M4 3h9v5H4zM13 5h4v5h-8v3M7.500 13h3v7h-3z"/><path d="M15.500 17h6M18.500 14v6" stroke-width="1.700"/>', paste: '<path d="M4 3h9v5H4zM13 5h4v5h-8v3M7.500 13h3v7h-3z"/><path d="M15 17l2.200 2.200L21.500 15"/>',
    dup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>', ldup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M12 14h4"/><circle cx="11.800" cy="14" r="1.200"/><circle cx="16.200" cy="14" r="1.200"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    size: '<path d="M3 21V9M3 21h12"/><path d="M8 4h12v12H8z" stroke-dasharray="2.500 2"/>', crop: '<path d="M6 2v16h16M2 6h16v16"/>', fx: '<rect x="8" y="8" width="12.500" height="12.500" rx="2.500" fill="currentColor" fill-opacity=".35" stroke="none"/><rect x="3.500" y="3.500" width="12.500" height="12.500" rx="2"/>',
    op: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>', flip: '<path d="M15 4h5v5"/><path d="M20 9a8 8 0 1 0-2 7"/>', name: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>', cl: '<rect x="6" y="6" width="12" height="12"/><path d="M6 2v2M6 20v2M18 2v2M18 20v2M2 6h2M20 6h2M2 18h2M20 18h2"/>',
    play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>', rec: '<rect x="8" y="3" width="7" height="12" rx="3.500"/><path d="M5 11a6.500 6.500 0 0 0 13 0M11.500 18v3M19 3v5M16.500 5.500h5"/>', trans: '<path d="M4 6h16M4 11h16M4 16h9"/><path d="M17 14v6M14 17h6"/>',
    open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', web: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>', addr: '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1"/><path d="M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/>',
    front: '<rect x="8" y="8" width="11" height="11" rx="1" fill="currentColor"/><path d="M5 15V5h10"/>', back: '<rect x="5" y="5" width="11" height="11" rx="1" fill="currentColor"/><path d="M19 9v10H9"/>', ctext: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3M11 12h6M11 16h4"/>', nn: '<path d="M6 3h8l4 4v14H6z"/><path d="M12 11v6M9 14h6"/>',
    all: '<path d="M6 9l6 6 6-6"/>', up: '<path d="M6 15l6-6 6 6"/>', turn: '<path d="M15 4h5v5"/><path d="M20 9a8 8 0 1 0-2 7"/>', turnl: '<path d="M9 4H4v5"/><path d="M4 9a8 8 0 1 1 2 7"/>', exp: '<path d="M12 4v10M8 10l4 4 4-4"/><path d="M5 17v3h14v-3"/>'
  };
  var CRB = { // button: [name, 1 when it opens its lines]
    col: ['Colour', 1], ink: ['Colour of the words', 1], let: ['Letters', 1], al: ['Align', 1], kind: ['Kind of card', 1], bg: ['Background', 1], size: ['Size', 1], name: ['Name'], cl: ['Clip contents'], exp: ['Export'], crop: ['Crop', 1], fx: ['Shadow, soft edge', 1], op: ['Opacity', 1], flip: ['Turn', 1],
    play: ['Play'], rec: ['Add by voice'], trans: ['Write it as cards'], open: ['Open'], web: ['Shows as', 1], addr: ['Copy the address'], copy: ['Copy look'], paste: ['Paste look'], dup: ['Duplicate'], ldup: ['Linked duplicate'], lock: ['Lock'], front: ['To the front'], back: ['To the back'], ctext: ['Copy text'], clink: ['Copy a link to this card'], nn: ['Copy to a new note']
  };
  CRI.clink = CRI.addr; CRI.col = CRI.bg = '<path d="M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z"/>'; CRI.ink = '<path d="M5 17L11.500 3 18 17M7.500 12h8"/><path d="M4 21h16" stroke-width="3"/>';
  var CRK = { // kind: [what it is called, its own buttons, more it can have in the row]
    sticky: ['a sticky', ['col', 'let', 'kind'], ['ink', 'al']], card: ['a card', ['col', 'let', 'kind'], ['ink', 'al']], sheet: ['a sheet', ['col', 'let', 'kind'], ['ink', 'al']], kraft: ['cardboard', ['col', 'let', 'kind'], ['ink', 'al']],
    text: ['plain text', ['ink', 'let', 'al', 'kind'], []], voice: ['a voice card', ['play', 'rec', 'col', 'let'], ['kind', 'ink', 'al']], ab: ['an artboard', ['bg', 'size', 'name', 'cl'], ['kind', 'exp']],
    pic: ['a picture', ['crop', 'fx', 'op', 'flip'], []], clip: ['a sound clip', ['play', 'trans', 'op'], []], file: ['a file', ['open', 'op'], []], link: ['a link', ['open', 'web', 'addr', 'op'], []], note: ['another note', ['open', 'addr', 'op'], []], live: ['a drawing shown live', ['op', 'size'], []] // (3.101)
  };
  var CREV = ['copy', 'paste', 'dup', 'ldup', 'lock'], CR = { open: '', id: null, arr: null, look: null };
  function crMore(q) { return ['size', 'front', 'back'].concat(q.ed ? ['ctext'] : [], ['clink'], q.k === 'ab' ? [] : ['nn']); }
  function crRow(q) { var K = CRK[q.kind], own = PREF.linRow && PREF.linRow[q.kind], ok = K[1].concat(K[2], CREV, crMore(q)); return own ? own.filter(function (k) { return ok.indexOf(k) >= 0; }) : K[1].concat(CREV).filter(function (k) { return k !== 'ldup' || (PREF.twin || {}).make !== 'ask'; }); }
  function crSvg(k) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + CRI[k] + '</svg>'; }
  function crMarks(ed) { // what every word of the card has: bold, italic, …; size, font and colour of its first words
    var m = { n: 0 }, all = {}, f = null, al = {}; ed.state.doc.descendants(function (nd) { if (nd.type.name === 'paragraph' || nd.type.name === 'heading') al[nd.attrs.textAlign || 'left'] = 1; }); al = Object.keys(al); m.al = al.length === 1 ? al[0] : ''; // (3.92)
    ed.state.doc.descendants(function (nd) {
      if (!nd.isText) return; m.n++; var has = {}; nd.marks.forEach(function (x) { has[x.type.name] = 1; if (!f && x.type.name === 'textStyle') f = x.attrs; }); if (!f) f = {}; Object.keys(has).forEach(function (k) { all[k] = (all[k] || 0) + 1; });
    });
    ['bold', 'italic', 'underline'].forEach(function (k) { m[k] = m.n > 0 && all[k] === m.n; }); m.fs = fontSizeOf(ed, f || {}); m.own = !!(f && f.fontSize); m.ff = f && f.fontFamily || ''; m.c = f && f.color || ''; return m;
  }
  function crC(t, attr, on, ic) { return '<button type="button" class="cr-c" ' + attr + (on == null ? '' : ' aria-pressed="' + !!on + '"') + '>' + (ic ? crSvg(ic) : '') + (t ? '<span>' + t + '</span>' : '') + '</button>'; }
  function crDot(c, attr, on, nm) { return '<button type="button" class="cr-d" ' + attr + ' aria-pressed="' + !!on + '" aria-label="' + nm + '" style="background:' + c + '"></button>'; }
  function crDef(c, attr, on) { return crC('<i class="cr-df" style="background:' + c + '"></i>Default', attr + ' aria-label="Default colour"', !!on); } // (3.93.2, #325)
  function crAny(what, cur) { return '<button type="button" class="cr-d any" data-cany="' + what + '" aria-pressed="' + !!cur + '" aria-label="Any colour (opens Colours)" style="background:' + (cur || 'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)') + '"></button>'; }
  function crSl(k, min, max, v, nm) { return '<input type="range" data-csl="' + k + '" min="' + min + '" max="' + max + '" step="1" value="' + Math.round(v) + '" aria-label="' + nm + '">'; }
  function crNum(k, v, nm) { return '<label class="cr-n">' + nm + '<input type="number" inputmode="numeric" data-cn="' + k + '" min="20" step="1" value="' + Math.round(v) + '"></label>'; }
  function crPart(k, q) { // [name of the line, its buttons]; several lines for some
    var m, c, B, any, on;
    if (k === 'col') { // (3.92, #306) the six or another palette, any colour, and My colours
      var cp = cardPal(), my = cardMine(), dot = function (x, a) { return x === q.base && !a ? crDef(x, 'data-cs="sc" data-v=""', on === x) : crDot(x, 'data-cs="sc" data-v="' + (x === q.base ? '' : x) + '"' + (a || ''), on === x, 'Colour ' + x); }; on = (q.sc || q.base).toLowerCase(); c = cp.id === 'paper' && q.st === 'sticky' ? cp.c : [q.base].concat(cp.c.filter(function (x) { return x !== q.base; }));
      return [['Colour', '<div class="cr-full"><button type="button" class="cr-c pal" data-cpal aria-haspopup="menu" aria-label="Palette: ' + esc(cp.name) + '"><span>' + esc(cp.name) + '</span> \u25be</button></div>' + c.map(function (x) { return dot(x); }).join('') + (cp.own ? '<button type="button" class="cr-d new" data-cadd="pal" aria-label="Add a colour to ' + esc(cp.name) + '">+</button>' : '') + crAny('sc', c.concat(my).indexOf(on) < 0 && on) +
        '<div class="cr-sub">My colours</div>' + my.map(function (x) { return dot(x, ' data-myc="' + x + '"'); }).join('') + '<button type="button" class="cr-d new" data-cadd="my" aria-label="Add to My colours">+</button>']];
    }
    if (k === 'bg') { B = ['#ffffff', '#fdf1dc', '#17324d']; c = q.ab.bg; any = c && (typeof c !== 'string' || B.indexOf(c) < 0); return [['Background', crC('None', 'data-cs="bg" data-v=""', !c) + B.map(function (x) { return crDot(x, 'data-cs="bg" data-v="' + x + '"', c === x, 'Background ' + x); }).join('') + crAny('bg', any && esc(typeof c === 'string' ? c : window.QNInk.grCss(c)))]]; }
    if (k === 'let' || k === 'ink') m = crMarks(q.ed);
    if (k === 'ink') { c = SWATCH.slice(0, 6); return [['Words', c.map(function (x) { return x === 'ink' ? crDef('var(--ink)', 'data-ct="c" data-v=""', !m.c) : crDot(x, 'data-ct="c" data-v="' + x + '"', m.c === x, 'Colour ' + x); }).join('') + crAny('ink', m.c && c.indexOf(m.c) < 0 && m.c)]]; }
    if (k === 'let') return [['Letters', crC('A\u2212', 'data-ct="fs" data-v="-1" aria-label="Smaller"') + '<b class="cr-v">' + m.fs + '</b>' + crC('A+', 'data-ct="fs" data-v="1" aria-label="Bigger"') + crC('<b>B</b>', 'data-ct="bold" aria-label="Bold"', m.bold) + crC('<i style="font-family:Georgia,serif">I</i>', 'data-ct="italic" aria-label="Italic"', m.italic) + crC('<u>U</u>', 'data-ct="underline" aria-label="Underline"', m.underline) +
      crC('<span style="font-family:' + esc(m.ff || 'var(--font)') + '">' + esc((allFonts().filter(function (x) { return x[0] === m.ff; })[0] || ['', 'Font'])[1].replace(' (standard)', '')) + '</span> \u25be', 'data-ct="ff" aria-label="Font"')]];
    if (k === 'al') { m = crMarks(q.ed); return [['Align', [['left', 'Left', 'M4 6h16M4 10.5h10M4 15h16M4 19.5h10'], ['center', 'Centre', 'M4 6h16M7 10.5h10M4 15h16M7 19.5h10'], ['right', 'Right', 'M4 6h16M10 10.5h10M4 15h16M10 19.5h10'], ['justify', 'Both sides', 'M4 6h16M4 10.5h16M4 15h16M4 19.5h16']].map(function (x) { return crC('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + x[2] + '"/></svg>', 'data-ct="al" data-v="' + x[0] + '" aria-label="' + x[1] + '" title="' + x[1] + '"', m.al === x[0]); }).join('')]]; } // (3.92)
    if (k === 'kind') { on = q.k === 'ab' ? 'ab' : q.k === 'text' ? 'text' : q.st; return [['Kind', PAPERS.concat([['ab', 'Artboard']], q.k === 'ab' ? [] : [['text', 'Text']]).map(function (x) { return crC(x[1], 'data-cs="kind" data-v="' + x[0] + '"', on === x[0]); }).join('')]]; }
    if (k === 'size') {
      c = [['Size', crNum('w', q.r.w, 'Width') + (q.k === 'text' ? '' : crNum('h', q.r.h, 'Height')) + (q.k === 'ab' || q.k === 'paper' ? crC('Turn', 'data-cturn', null, 'turn') : '')]];
      if (q.k === 'ab') c = [['Ready sizes', ABSIZE.map(function (s) { return crC(s[0], 'data-cabs="' + s[1] + ',' + s[2] + '" title="' + s[1] + ' \u00d7 ' + s[2] + '"', Math.round(q.r.w) === s[1] && Math.round(q.r.h) === s[2]); }).join('')]].concat(c, [['On it', crC('Stays', 'data-cgrow="0" title="Only the frame changes"', !INKOPT.artboard.grow) + crC('Grows along', 'data-cgrow="1" title="Everything on it grows or shrinks with the frame"', !!INKOPT.artboard.grow)]]);
      return c;
    }
    if (k === 'crop') return [['Crop', q.crop ? crC('Whole picture', 'data-cs="crop" data-v="all"') + crC('Cancel', 'data-cs="crop" data-v="no"') + crC('Done', 'data-cs="crop" data-v="ok"', true) : crC('Crop', 'data-cb="crop"', null, 'crop')]];
    if (k === 'op') return [['Opacity', crSl('o', 5, 100, q.fx.o * 100, 'Opacity')]];
    if (k === 'flip') return [['Turn', crC('Left', 'data-cs="rot-90"', null, 'turnl') + crC('Right', 'data-cs="rot90"', null, 'turn')]];
    if (k === 'fx') { m = q.fx.s; c = [['Soft edge', crSl('fxe', 0, 60, q.fx.e, 'Soft edge')], ['Shadow', crC('Off', 'data-cs="sd" data-v="0"', !m) + crC('On', 'data-cs="sd" data-v="1"', !!m) + (m ? crAny('sdc', m.c) : '')]]; return m ? c.concat([['Strength', crSl('sdo', 5, 100, m.o * 100, 'Strength')], ['Softness', crSl('sdb', 0, 60, m.b, 'Softness')], ['Distance', crSl('sdf', 0, 80, m.f, 'Distance')], ['Direction', crSl('sda', 0, 359, m.a, 'Direction')]]) : c; }
    if (k === 'web') return [['Shows as', [['link', 'Link card'], ['web', 'Page in a window'], ['thumb', 'Picture of it']].map(function (x) { return crC(x[1], 'data-cs="web" data-v="' + x[0] + '"', q.mk === x[0]); }).join('')]];
    return [];
  }
  function crBtn(k) { return crC(CRB[k][0], 'data-cb="' + k + '"', null, k); }
  function crAll(q) { // every setting: this kind's own, those of cards with words, those of every card
    var K = CRK[q.kind], P = function (l) { return l.reduce(function (a, k) { return a.concat(crPart(k, q)); }, []); }, own = [], words = [], n = q.ed ? 'Every card with words' : '';
    if (q.ed) { words = P((q.k === 'text' ? [] : ['ink']).concat(['let', 'al', 'kind'])); own = q.k === 'text' ? P(['ink']) : P(['col']); if (q.kind === 'voice') own.unshift(['Recording', crBtn('play') + crBtn('rec')]); }
    if (q.k === 'ab') own = [['Name', crC(esc(q.nm.length > 24 ? q.nm.slice(0, 23) + '\u2026' : q.nm), 'data-cb="name"', null, 'name') + crBtn('exp')]].concat(P(['bg', 'size']), [['Contents', crC(CRB.cl[0], 'data-cb="cl"', q.ab.cl, 'cl')]], P(['kind']));
    if (q.kind === 'pic') own = P(['crop', 'flip', 'op', 'fx']); if (q.kind === 'clip') own = [['Clip', crBtn('play') + crBtn('trans')]].concat(P(['op'])); if (q.kind === 'file') own = [['File', crBtn('open')]].concat(P(['op']));
    if (q.kind === 'link') own = [['Link', crBtn('open') + crBtn('addr')]].concat(P(['web', 'op'])); if (q.kind === 'note') own = [['Note', crBtn('open') + crBtn('addr')]].concat(P(['op']));
    var ev = [['Look', crBtn('copy') + crBtn('paste')]].concat(q.k === 'ab' ? [] : P(['size']), [['On the page', crBtn('front') + crBtn('back')], ['This card', crBtn('dup') + crBtn('ldup') + crC(q.lock ? 'Unlock' : 'Lock', 'data-cb="lock"', q.lock, 'lock')], ['Send', (q.ed ? crBtn('ctext') : '') + crC('Copy link', 'data-cb="clink"', null, 'clink') + (q.k === 'ab' ? '' : crBtn('nn') + crC('Move to a new note', 'data-cs="nn" data-v="nn-move"'))]]);
    return '<h4>Only ' + K[0] + (q.side ? '' : '<button type="button" data-carr="on">Arrange this row</button>') + '</h4>' + crLines(own) + (words.length ? '<h4>' + n + '</h4>' + crLines(words) : '') + '<h4>Every card</h4>' + crLines(ev);
  }
  function crLines(L) { return L.map(function (l) { return '<div class="cr-l" role="group" aria-label="' + l[0] + '"><span>' + l[0] + '</span><div>' + l[1] + '</div></div>'; }).join(''); }
  function crArr(q) { // which buttons are in the row, and in which order
    var row = crRow(q), K = CRK[q.kind], rest = K[1].concat(K[2], CREV, crMore(q)).filter(function (k, i, a) { return row.indexOf(k) < 0 && a.indexOf(k) === i; }), one = function (k) { return crC(CRB[k][0], 'data-ca="' + k + '"', CR.arr === k, k); };
    return '<h4>In the row<button type="button" data-carr="off">Done</button></h4><p>For ' + K[0] + ', on this device. Tap one, then move it or take it out. What finds no room is behind the arrow.</p><div class="cr-l"><div>' + row.map(one).join('') + '</div></div>' +
      '<div class="cr-l"><div>' + crC('\u2039 Earlier', 'data-cam="-1"' + (CR.arr ? '' : ' disabled')) + crC('Later \u203a', 'data-cam="1"' + (CR.arr ? '' : ' disabled')) + crC('Take out', 'data-cam="0"' + (CR.arr ? '' : ' disabled')) + crC('Reset', 'data-cam="r"') + '</div></div>' + (rest.length ? '<h4>Tap to put it in the row</h4><div class="cr-l"><div>' + rest.map(one).join('') + '</div></div>' : '');
  }
  function crIcon(k, q) { // a button of the row: colours show themselves
    var on = CR.open === k || k === 'lock' && q.lock || k === 'cl' && q.ab && q.ab.cl, in1 = crSvg(k), nm = k === 'lock' && q.lock ? 'Unlock' : CRB[k][0], w = '', c;
    if (k === 'col') in1 = '<i class="dt" style="background:' + esc(q.sc || q.base) + '"></i>';
    if (k === 'ink') { c = crMarks(q.ed).c; in1 = '<i class="dt" style="background:' + esc(c || 'var(--ink)') + '"></i>'; }
    if (k === 'bg') { c = q.ab.bg; in1 = '<i class="dt' + (c ? '' : ' no') + '" style="background:' + (c ? esc(typeof c === 'string' ? c : window.QNInk.grCss(c)) : 'none') + '"></i>'; }
    if (k === 'play') { c = (q.au || []).reduce(function (a, x) { return a + Math.max(0, (x.e || 0) - (x.s || 0)); }, 0); w = c ? vClock(c) : 'Play'; }
    if (k === 'open') w = 'Open';
    return '<button type="button" class="cr-b' + (w ? ' w' : '') + (q.lock && !/^(lock|copy|dup|play|open|addr|ctext|clink|nn)$/.test(k) ? ' dim' : '') + '" data-cb="' + k + '"' + (CRB[k][1] ? ' aria-expanded="' + (CR.open === k) + '"' : '') + (on ? ' aria-pressed="true"' : '') + ' aria-label="' + nm + '" title="' + nm + '">' + in1 + (w ? '<span>' + w + '</span>' : '') + '</button>';
  }
  function crDraw(host, q) {
    if (!q) return; CR.host = host; CR.q = q; if (CR.id !== q.id) { var kk = CRK[q.kind]; CR.id = q.id; CR.arr = null; if (CR.open !== 'all' && (q.lock || CR.open === 'crop' || kk[1].concat(kk[2], crMore(q)).indexOf(CR.open) < 0)) CR.open = ''; } // (3.92) what is open stays open for the next card, if it has that too
    if (q.crop) CR.open = 'crop'; else if (CR.open === 'crop') CR.open = '';
    if (q.side || CR.side) { CR.side = !!q.side; CR.open = q.side ? 'all' : ''; } if (!q.fl) CR.flo = false; // (3.92) the panel shows everything
    var big = CR.open === 'all' || CR.open === 'arr', shut = !!q.fl && big && !CR.flo; // scrolled away: a long list opens again only when asked
    var room = q.w - 8 - 46, row = crRow(q), h = '', n = 0, own = CRK[q.kind][1].concat(CRK[q.kind][2]), was = null, k, wd;
    for (var i = 0; i < row.length; i++) { k = row[i]; wd = k === 'open' ? 88 : k === 'play' ? 88 : 44; if (room < wd) break; var o = own.indexOf(k) >= 0; if (was === true && !o) { if (room < wd + 9) break; h += '<i class="cr-dv"></i>'; room -= 9; } was = o; h += crIcon(k, q); room -= wd; n++; }
    h = '<div class="cr-row" role="toolbar" aria-label="Settings of this card">' + h + '<span class="cr-sp"></span><button type="button" class="cr-b" data-cb="all" aria-expanded="' + (CR.open === 'all' && !shut) + '"' + (big && !shut ? ' aria-pressed="true"' : '') + ' aria-label="All settings" title="All settings">' + crSvg(q.fl === 'dn' ? 'up' : 'all') + '</button></div>';
    var p = !CR.open || shut ? '' : '<div class="cr-pan' + (CR.open === 'all' || CR.open === 'arr' ? ' big' : { op: 1, fx: 1 }[CR.open] ? '' : ' one') + '">' + (CR.open === 'all' ? crAll(q) : CR.open === 'arr' ? crArr(q) : crLines(crPart(CR.open, q))) + '</div>';
    if (q.fl) h = '<button type="button" class="cr-who" data-cwho aria-label="Back to this card">' + esc(q.nm.length > 60 ? q.nm.slice(0, 59) + '\u2026' : q.nm) + '</button>' + h;
    h = q.side ? p : (q.fl === 'dn' ? p + h : h + p) + (q.fl ? '' : '<button type="button" class="lin-add b" data-ln="below" aria-label="Add a card below" title="Add a card below"><svg class="pl" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg></button>');
    host.classList.toggle('low', q.fl === 'dn'); host.classList.toggle('slim', q.w < 330); host.classList.toggle('open', big);
    if (host._h !== h) { var sc = host.querySelector('.cr-pan'), y = sc ? sc.scrollTop : 0; host.innerHTML = h; host._h = h; if (y && (sc = host.querySelector('.cr-pan'))) sc.scrollTop = y; }
    if (!host._on) { host._on = true; crWire(host); }
  }
  function crSee() { // what just opened under the card is on the screen
    var h = CR.host, c = h && h.closest('.lin-col'), p = h && h.querySelector('.cr-pan'); if (CR.side || CR.q && CR.q.fl) return; // (3.92) the card and its settings are on the screen both
    if (p && !c) { var k = document.querySelector('.lin-c.hand'), q = k && k.closest('.lin-col'); if (!q) return; var kr = k.getBoundingClientRect(), qr = q.getBoundingClientRect(), hid = kr.bottom - p.getBoundingClientRect().top + 12; if (hid > 0) q.scrollTop += Math.min(hid, kr.top - qr.top - 80); return; } // at the bottom: the card stays in view above it
    if (!c || !p) return; var r = c.getBoundingClientRect(), a = h.getBoundingClientRect(), b = p.getBoundingClientRect(), end = Math.min(r.bottom, innerHeight) - 96;
    if (b.bottom > end) c.scrollTop += Math.min(b.bottom - end, a.top - r.top - 70);
  }
  function crSet(k, v, live) { if (S.canvas) S.canvas.linSet(k, v, live); }
  function crText(f) { if (S.canvas) S.canvas.linText(f); }
  function crRedo(open) { CR.open = open; S.canvas.linRowDraw(); if (open) crSee(); }
  var CRFS = [8, 10, 12, 14, 15, 17, 19, 21, 24, 28, 32, 36, 40, 48, 56, 64, 80, 96, 120, 160];
  function crPress(k, b) {
    var q = CR.q;
    if (k === 'all') { var up = CR.open === 'all' || CR.open === 'arr'; if (q.fl && up && !CR.flo) { CR.flo = true; return crRedo(CR.open); } CR.flo = !!q.fl; return crRedo(up ? '' : 'all'); }
    if (CRB[k][1]) { if (q.lock) return crSet('kind', ''); if (k === 'crop') { if (q.crop) return crSet('crop', 'no'); CR.open = 'crop'; crSet('crop', 'on'); if (CR.open === 'crop' && !(S.canvas.linInfo() || {}).crop) CR.open = ''; return crSee(); } if (q.crop) crSet('crop', 'no'); return crRedo(CR.open === k ? '' : k); }
    if (k === 'copy' || k === 'paste') return crSet('look', k); if (k === 'dup' || k === 'ldup' || k === 'name' || k === 'rec' || k === 'trans' || k === 'ctext' || k === 'clink') return crSet(k);
    if (k === 'lock') return crSet('lock', !q.lock); if (k === 'cl') return crSet('cl', !q.ab.cl); if (k === 'front' || k === 'back') return crSet('arr', k); if (k === 'nn') return crSet('nn', 'nn-copy');
    if (k === 'exp') { S.canvas.exportArtboard(q.id); return; }
    if (k === 'play') { if (q.au) { var pb = document.querySelector('.lin-c.hand [data-ln=play]'); if (pb) voicePlay(q.au, pb); return; } var pl = CR.host.querySelector('.cr-play') || CR.host.insertBefore(document.createElement('div'), CR.host.lastChild); if (!pl.className) { pl.className = 'cr-play'; pl.innerHTML = '<button type="button" class="hidden"></button>'; } voicePlay([{ f: refName(q.src), s: 0, e: 0 }], pl.firstChild); return; }
    if (k === 'open') { if (q.kind === 'note') return canvasHooks.linOpen(q.src); if (q.kind === 'link') { window.open(q.src, '_blank', 'noopener'); return; } attachmentUrl(refName(q.src)).catch(function () { return null; }).then(function (u) { if (!u) { toast('That file isn\u2019t here yet (it may still be on its way from Drive).'); return; } var l = document.createElement('a'); l.href = u; l.target = '_blank'; l.rel = 'noopener'; if (q.kind === 'file' && q.mk === 'file') l.download = q.ttl || 'file'; document.body.appendChild(l); l.click(); l.remove(); }); return; }
    if (k === 'addr') { var t = q.src, ok = function () { toast(q.kind === 'note' ? 'Link to that note copied.' : 'Address copied.'); }; if (q.kind === 'note') S.copiedLink = t; if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, function () { toast('Couldn\u2019t copy it here.'); }); else toast('Couldn\u2019t copy it here.'); }
  }
  function crColour(b) { // any colour, from the Colours card
    var w = b.dataset.cany, q = CR.q, cur = w === 'sc' ? q.sc || q.base : w === 'sdc' ? q.fx.s.c : w === 'ink' ? crMarks(q.ed).c || 'ink' : typeof q.ab.bg === 'string' ? q.ab.bg : q.ab.bg ? q.ab.bg.s[0][1] : '#ffffff', id = q.id;
    if (q.lock) return crSet('kind', '');
    colourPop(b, { k: 'cr:' + w, get: function () { return cur; }, set: function (c, done) {
      if (!S.canvas || !(S.canvas.linInfo() || {}).id || S.canvas.linInfo().id !== id) return; cur = c;
      if (w === 'ink') { if (done) crText(function (x) { (c && c !== 'ink' ? x.setColor(c) : x.unsetColor()).run(); }); return; }
      crSet(w, c === 'ink' ? '#2b2723' : c, !done);
    }, grad: w === 'bg' ? { get: function () { var a = (S.canvas.linInfo() || {}).ab; return a && a.bg && typeof a.bg === 'object' ? a.bg : null; }, set: function (g) { crSet('bg', g); } } : null });
  }
  function crWire(host) {
    var held = 0, t = 0;
    host.addEventListener('pointerdown', function (e) { if (e.target.closest('.lin-add')) return; e.stopPropagation(); clearTimeout(t); held = 0; var b = e.target.closest('.cr-b'); if (b && e.pointerType !== 'mouse') t = setTimeout(function () { held = Date.now(); toast(b.getAttribute('aria-label'), null, null, 1600); }, 520); }); // held: its name
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (k) { host.addEventListener(k, function () { clearTimeout(t); }); });
    ['pointerup', 'pointercancel', 'touchend'].forEach(function (k) { host.addEventListener(k, function (e) { if (e.target.dataset.csl) setTimeout(function () { if (S.canvas && S.canvas.linStill) S.canvas.linStill(); }, 60); }); });
    host.addEventListener('contextmenu', function (e) { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
    host.addEventListener('keydown', function (e) { if (e.target.dataset.cn) { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); } });
    host.addEventListener('input', function (e) { var k = e.target.dataset.csl; if (k) crSet(k, k === 'o' ? +e.target.value / 100 : e.target.value, true); });
    host.addEventListener('change', function (e) {
      var k = e.target.dataset.csl, n = e.target.dataset.cn, v = +e.target.value; if (k) { crSet(k, k === 'o' ? v / 100 : e.target.value); return; }
      if (n) { if (!(v > 0)) { CR.host._h = ''; S.canvas.linRowDraw(); return; } var z = { grow: !!INKOPT.artboard.grow }; z[n] = v; crSet('size', z); }
    });
    host.addEventListener('click', function (e) {
      if (e.target.closest('.lin-add')) return; e.stopPropagation(); if (held && Date.now() - held < 900) { held = 0; return; } var b = e.target.closest('button'), d = b && b.dataset, q = CR.q; if (!b || b.disabled) return;
      if (d.cb) return crPress(d.cb, b); if (d.cany) return crColour(b);
      if (d.cwho != null) return S.canvas.linHandBack();
      if (d.cpal != null) return q.lock ? crSet('kind', '') : cardPalPick(b, function () { S.canvas.linRowDraw(); crSee(); });
      if (d.cadd) { if (q.lock) return crSet('kind', ''); var qid = q.id, T = cardKeep(d.cadd === 'pal' ? cardPal().own.c : null, function () { return q.sc || q.base; }, function (c, done) { if ((S.canvas && S.canvas.linInfo() || {}).id === qid) crSet('sc', c, !done); }); if (T) colourPop(b, T); return; } // (3.92, #306)
      if (d.cs) return crSet(d.cs, d.cs === 'crop' ? d.v : d.v === '' ? null : d.v);
      if (d.ct) {
        if (d.ct === 'ff') { if (q.lock) return crSet('kind', ''); popAt(b, allFonts().map(function (f) { return '<button data-v="' + esc(f[0]) + '" style="font-family:' + esc(f[2]) + ';font-size:16px">' + f[1] + '</button>'; }).join(''), function (p) { $('pop').classList.add('hidden'); crText(function (c) { (p.dataset.v ? c.setFontFamily(p.dataset.v) : c.unsetFontFamily()).run(); }); }); return; }
        var m = crMarks(q.ed);
        crText(function (c) {
          if (d.ct === 'al') c.setTextAlign(d.v).run(); // (3.92)
          else if (d.ct === 'c') (d.v ? c.setColor(d.v) : c.unsetColor()).run();
          else if (d.ct === 'fs') { var L = d.v > 0 ? CRFS.filter(function (x) { return x > m.fs; }) : CRFS.filter(function (x) { return x < m.fs; }).reverse(), v = L.length ? L[0] : m.fs; (v === 17 ? c.unsetFontSize() : c.setFontSize(v + 'px')).run(); }
          else { var N = { bold: 'Bold', italic: 'Italic', underline: 'Underline' }[d.ct]; c[(m[d.ct] ? 'unset' : 'set') + N]().run(); }
        }); return;
      }
      if (b.hasAttribute('data-cturn')) return crSet('size', { w: q.r.h, h: q.r.w });
      if (d.cabs) { var z = d.cabs.split(','); return crSet('size', { w: +z[0], h: +z[1], grow: !!INKOPT.artboard.grow }); }
      if (d.cgrow != null) { INKOPT.artboard.grow = d.cgrow === '1'; savePref(); return S.canvas.linRowDraw(); }
      if (d.carr) { CR.arr = null; return crRedo(d.carr === 'on' ? 'arr' : 'all'); }
      if (d.ca || d.cam) {
        var row = crRow(q), i = row.indexOf(d.ca || CR.arr);
        if (d.ca) { if (i < 0) row.push(d.ca); CR.arr = CR.arr === d.ca && i >= 0 ? null : d.ca; } else if (d.cam === 'r') { CR.arr = null; row = null; }
        else if (i >= 0) { row.splice(i, 1); if (d.cam === '0') CR.arr = null; else row.splice(Math.max(0, Math.min(row.length, i + +d.cam)), 0, CR.arr); }
        PREF.linRow = PREF.linRow || {}; if (row) PREF.linRow[q.kind] = row; else delete PREF.linRow[q.kind]; savePref(); S.canvas.linRowDraw();
      }
    });
  }
  canvasHooks.linRow = crDraw;
  canvasHooks.linRowShut = function (ask) { if (!CR.open || !CR.host || !CR.host.isConnected) return false; if (!ask) crRedo(''); return true; };
  canvasHooks.linLook = function (L) { if (L) CR.look = L; return CR.look; };
  canvasHooks.linTrans = function (id) { var c = S.canvas && S.canvas.ink().clips().filter(function (x) { return x.id === id; })[0]; if (c) tClip(c); };

  // ---------- What's new: a few illustrated slides, once after each update (and a short tour on first use) ----------
  var A = 'var(--accent)', Y = '#f2c94c', INKC = 'var(--ink)', MUT = 'var(--muted)', SOFT = 'var(--accent-soft)', SURF = 'var(--surface)', RULE = 'var(--rule)';
  function art(inner) { return '<svg viewBox="0 0 240 140" class="wn-art" aria-hidden="true">' + inner + '</svg>'; }
  var SLIDES = [
    { t: 'The space comes along, and gives back', d: 'The space is a clipboard now too. Open a note in any folder and it is there: pull cards in, or send words you picked. Then open another note, tap a card, and Put down: one, some or all of them, as often as you like. They come as a plain copy, with the way back to where they were, or as a live card that follows its note. Or pull one out to the place you want. In its own note the space is still where you arrange, connect and write. Tap its name to choose: only when pinned, a slim row in place of the window. Collect puts its words here too; All in one card is in the three dots.',
      a: art('<rect x="14" y="12" width="92" height="60" rx="8" fill="' + SURF + '" stroke="' + A + '" stroke-width="2.5"/><rect x="24" y="24" width="32" height="22" rx="3" fill="' + Y + '"/><rect x="64" y="24" width="32" height="22" rx="3" fill="' + Y + '"/><rect x="24" y="52" width="32" height="12" rx="3" fill="' + SOFT + '"/><path d="M60 78v16M110 42h22M110 60c40 4 60 8 66 30" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-dasharray="5 5"/>' + [[24, 100], [140, 22], [140, 100]].map(function (q) { return '<rect x="' + q[0] + '" y="' + q[1] + '" width="76" height="32" rx="6" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="' + (q[0] + 8) + '" y="' + (q[1] + 7) + '" width="28" height="18" rx="3" fill="' + Y + '"/><rect x="' + (q[0] + 42) + '" y="' + (q[1] + 7) + '" width="26" height="18" rx="3" fill="' + SOFT + '"/>'; }).join('')) },
    { t: 'The space: parts of texts, and cards from other notes', d: 'Only some words of a card in the space: while typing, pick them and tap Space in the small menu, or pick them on the page with Select and pull them over the window. Tap the name of the space to choose: tick lines on a card instead, or a live part, where a change shows in both places. From a note in the window lists your other notes: tick some, or cards in them. In another note, To the space asks which one; what you pick waits and goes in when you go back. A linked card can also have its own words: tap its mark, or choose Only here while you type.',
      a: art('<rect x="18" y="12" width="204" height="78" rx="10" fill="' + SURF + '" stroke="' + A + '" stroke-width="2.5"/><rect x="32" y="26" width="58" height="34" rx="4" fill="' + Y + '"/><path d="M40 38h40M40 48h28" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><rect x="108" y="24" width="48" height="50" rx="4" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><path d="M108 36h48" stroke="' + A + '" stroke-width="2"/><path d="M116 48h30M116 58h22" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><rect x="32" y="102" width="92" height="36" rx="4" fill="' + Y + '"/><path d="M42 112h66M42 128h50" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round" opacity=".35"/><path d="M42 120h58" stroke="' + A + '" stroke-width="7" stroke-linecap="round"/><path d="M62 100V70M54 77l8-8 8 8" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M168 28l6 6 12-12" fill="none" stroke="' + A + '" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M168 54l6 6 12-12" fill="none" stroke="' + A + '" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'The space: bring cards together', d: 'Tap Space, beside Map: a small window opens over your note. Hold a card and pull it in, or tap To the space; the original stays where it is, and both have the same words. In the window move the cards, pull a dot from one to another to connect them, or tap several and then What follows, and write what you make of them. Pull that card out onto a card in the note and it is there too. The space is an artboard on your page: the four corners open it large, with every tool. Tap its name for more spaces, or to make it a drawer.',
      a: art('<rect x="18" y="14" width="204" height="74" rx="10" fill="' + SURF + '" stroke="' + A + '" stroke-width="2.5"/><rect x="34" y="26" width="46" height="28" rx="4" fill="' + Y + '"/><rect x="102" y="22" width="46" height="28" rx="4" fill="' + Y + '"/><rect x="152" y="58" width="56" height="24" rx="4" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><path d="M80 44C110 66 124 70 146 70M140 50c4 8 8 12 14 14" fill="none" stroke="' + INKC + '" stroke-width="2.5" stroke-linecap="round" opacity=".7"/><rect x="34" y="102" width="70" height="28" rx="4" fill="' + Y + '"/><rect x="116" y="102" width="70" height="28" rx="4" fill="' + Y + '"/><path d="M68 98V66M59 74l9-9 9 9" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Linked duplicates: one card in two places', d: 'Pick something and tap Linked duplicate, beside Duplicate. Change the words in one and the other changes; each keeps its own place, size and colour. A small mark says in how many places it is: tap it to go there, or to unlink this one. An artboard can be duplicated with linked cards, and a drawing shows its original live. In Nest, drop a card on another and choose Linked duplicate here. Settings \u203a Look has two ways of making them and of showing the mark.',
      a: art('<rect x="24" y="30" width="80" height="62" rx="5" fill="' + Y + '"/><rect x="136" y="44" width="80" height="62" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><path d="M36 48h52M36 60h40M148 62h52M148 74h40" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M104 74c14 0 18 8 32 8" fill="none" stroke="' + A + '" stroke-width="3" stroke-dasharray="5 4"/><rect x="62" y="84" width="34" height="16" rx="8" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="174" y="98" width="34" height="16" rx="8" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><path d="M72 92h14M184 106h14" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'Nest: see the card in focus, and make space', d: 'While you scroll, corners show which card the ones beside it belong to. The Nest button \u203a Widths, focus, stop, faint can also make the others fainter or lift it. Each card says what it is: Sticky, Artboard, Text. Pull the + above or below a card away from it and space opens there, to show sets without a new parent; the page and Tidy keep it. Back and forward are at the right now, with a new button: a strip of the cards you opened, to swipe along or tap. By the thumb puts them on a small bar you can move.',
      a: art('<rect x="14" y="26" width="38" height="30" rx="5" fill="' + SOFT + '"/><rect x="188" y="26" width="38" height="22" rx="5" fill="' + SOFT + '"/><rect x="188" y="54" width="38" height="22" rx="5" fill="' + SOFT + '"/><rect x="70" y="22" width="100" height="38" rx="5" fill="' + Y + '"/><path d="M64 30v-10a4 4 0 0 1 4-4h12M160 16h12a4 4 0 0 1 4 4v10M176 52v10a4 4 0 0 1-4 4h-12M80 66H68a4 4 0 0 1-4-4V52" fill="none" stroke="' + A + '" stroke-width="3.5" stroke-linecap="round"/><path d="M80 34h56M80 46h36" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round" opacity=".7"/><path d="M120 72v16M114 83l6 6 6-6" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><rect x="70" y="96" width="100" height="30" rx="5" fill="' + Y + '"/><path d="M80 111h48" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round" opacity=".7"/>') },
    { t: 'The map, used your way', d: 'A new button on the map has four ways. Look first: a tap moves only the frame and the page waits; tap the frame to go there. Drag: only pulling the frame moves the page. Tap: a tap goes there at once, and a pull only moves the map. Both is as before. The small map in Nest follows them too. Settings \u203a Look puts the four in a row under the map, and shows one frame or two while you look.',
      a: art('<rect x="30" y="14" width="180" height="112" rx="10" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="44" y="28" width="58" height="40" rx="4" fill="' + SOFT + '"/><rect x="120" y="28" width="76" height="30" rx="4" fill="' + Y + '"/><rect x="44" y="82" width="44" height="30" rx="4" fill="' + Y + '"/><rect x="120" y="70" width="76" height="42" rx="4" fill="' + SOFT + '"/><rect x="50" y="34" width="50" height="62" rx="5" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-dasharray="6 5"/><rect x="134" y="44" width="50" height="62" rx="5" fill="' + A + '" fill-opacity=".22" stroke="' + A + '" stroke-width="3.5"/><path d="M106 65h18M117 58l7 7-7 7" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Tidy leaves what you placed by hand', d: 'What you move or size by hand now stays when you tidy the page, and the rest goes round it. In the Tidy card, Choose shows a tick box on each of those things, on the page or in a list, with All and None: tick what Tidy may put in order again. The zoom menu has a new line, Names: show all, only the ones you gave, only on what is picked, or never, and choose what they do when you zoom out.',
      a: art('<rect x="22" y="18" width="196" height="104" rx="8" fill="' + SOFT + '" stroke="' + MUT + '" stroke-width="2"/><rect x="40" y="38" width="48" height="42" rx="4" fill="' + Y + '"/><rect x="40" y="90" width="48" height="22" rx="4" fill="' + Y + '"/><rect x="112" y="40" width="74" height="58" rx="4" fill="' + Y + '" stroke="' + A + '" stroke-width="3" stroke-dasharray="6 4"/><rect x="173" y="27" width="26" height="26" rx="7" fill="' + A + '"/><path d="M179 40l5 5 9-10" fill="none" stroke="' + SURF + '" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Hold a tool bar to move it, and lay it down', d: 'The short line on the bars is gone: hold a bar anywhere, then drag it. At the top or bottom of the screen it lies down, at the sides it stands up, and its shelves lie along it. Hold and let go for a menu: turn it, arrange its tools, put it back. To change the order of tools as before, choose \u201cThe tool, along the bar\u201d in Settings \u203a Look. In Nest, Stop at the end now keeps a swipe inside a group; swipe again at the end, against an elastic, and the next parent and its cards come.',
      a: art('<rect x="30" y="14" width="26" height="92" rx="13" fill="none" stroke="' + MUT + '" stroke-width="2" stroke-dasharray="5 4"/><rect x="72" y="96" width="140" height="30" rx="15" fill="' + INKC + '"/>' + [0, 1, 2, 3, 4].map(function (i) { return '<circle cx="' + (88 + i * 27) + '" cy="111" r="' + (i === 1 ? 11 : 6) + '" fill="' + (i === 1 ? A : SURF) + '" opacity="' + (i === 1 ? 1 : .6) + '"/>'; }).join('') + '<rect x="84" y="64" width="116" height="24" rx="8" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><path d="M94 80c8-14 12 6 22-6" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><circle cx="140" cy="76" r="6" fill="' + Y + '"/><circle cx="164" cy="76" r="4" fill="' + INKC + '"/><path d="M62 40c30 0 60 8 74 18M128 48l9 11-14 2" fill="none" stroke="' + A + '" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Nest: one wide column in the middle', d: 'Middle is a third look for Nest: the level you are in is wide and in the middle, its parents and children are small at the edges. Tap one of those and it comes to the middle. The Nest button \u203a Widths, stop, faint: set the widths with one slider, or share the screen between the levels. Lineage and Middle can also stop at the last card of a group, until you pull a little further, and you choose how faint other branches are and how far back they sit.',
      a: art('<g opacity=".5"><rect x="10" y="34" width="38" height="26" rx="5" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/><rect x="10" y="68" width="38" height="26" rx="5" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/></g><rect x="60" y="22" width="118" height="78" rx="9" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/><path d="M74 42h88M74 58h78M74 74h50" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><rect x="60" y="110" width="118" height="30" rx="9" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="190" y="22" width="40" height="28" rx="4" fill="' + Y + '"/><rect x="190" y="57" width="40" height="28" rx="4" fill="' + Y + '"/><rect x="190" y="102" width="40" height="28" rx="4" fill="' + Y + '" opacity=".4"/>') },
    { t: 'Tables that work things out, and look the way you want', d: 'Type in a table: strips show above its columns and beside its rows. Tap one to add, sort, colour or delete; pull it to move; pull between two for the width. \u03a3 gives the sum, average and more of the numbers above, or type = and tap the cells, as in =B2\u00d7C2. Results change with the numbers. The table button opens it all as a card, with ready looks. Tap a --- line, or a connector, for its colour, kind and thickness.',
      a: art('<rect x="36" y="26" width="168" height="98" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M36 32a6 6 0 0 1 6-6h156a6 6 0 0 1 6 6v18H36z" fill="' + A + '" opacity=".85"/><path d="M36 74h168M36 98h168M148 50v74" stroke="' + RULE + '" stroke-width="1.5"/><rect x="40" y="13" width="104" height="7" rx="3.5" fill="' + RULE + '"/><rect x="150" y="13" width="52" height="7" rx="3.5" fill="' + A + '"/><path d="M48 62h50M48 86h36M48 111h44" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round" opacity=".6"/><g font-size="13" font-weight="700" fill="' + INKC + '" text-anchor="end"><text x="196" y="67">1200</text><text x="196" y="91">2400</text><text x="196" y="116">3600</text></g><rect x="150" y="100" width="53" height="23" rx="3" fill="none" stroke="' + A + '" stroke-width="2.5"/><text x="140" y="117" font-size="17" font-weight="700" text-anchor="end" fill="' + A + '">\u03a3</text>') },
    { t: 'Folder names in full', d: 'Folder tiles now show the whole name, under the icon. Settings \u203a Look \u203a Folder names also has Two across, As wide as the name, and As before. Settings stands in its own shaded band at the foot of the side menu. The \u00d7 that closes a note now comes after the open notes button.',
      a: art('<rect x="24" y="30" width="58" height="72" rx="9" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="91" y="30" width="58" height="72" rx="9" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="158" y="30" width="58" height="72" rx="9" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M34 42h7l3 3h10v11H34zM101 42h7l3 3h10v11h-20zM168 42h7l3 3h10v11h-20z" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-linejoin="round"/><path d="M34 72h38M34 86h26M101 72h38M101 86h32M168 72h38M168 86h20" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Moving and turning, with numbers', d: 'With Select, the box now turns along with the thing, and it is still turned when you pick it again later. While you turn, the degrees show; while you move, how far it is from the edges of its artboard. Things are held for a moment at edges, middles and straight angles; pull on and they let go. Select, shelf 3 (Move and turn) sets how strongly, and what shows where.',
      a: art('<rect x="24" y="12" width="192" height="116" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><g transform="rotate(27 112 76)"><rect x="80" y="52" width="64" height="48" rx="4" fill="' + Y + '"/><rect x="74" y="46" width="76" height="60" rx="5" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-dasharray="6 4"/><path d="M112 46V34" stroke="' + A + '" stroke-width="2.5"/><circle cx="112" cy="28" r="6" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/></g><rect x="150" y="20" width="44" height="22" rx="11" fill="' + INKC + '"/><text x="172" y="36" text-anchor="middle" font-size="14" font-weight="700" fill="' + SURF + '">27°</text><path d="M24 76h42M24 70v12M66 70v12" stroke="' + INKC + '" stroke-width="2.5"/>') },
    { t: 'Close a note with \u00d7, and a safer Delete', d: 'The \u00d7 beside Back closes the note and takes it off your open notes; Back keeps it there, as before. Settings \u203a Look puts the \u00d7 at the far right. A picked text or paper shows a curve at its corner: drag it to resize. Delete no longer stands open: it is the last thing in the new \u2022\u2022\u2022 list, with Duplicate, Lock and Bring to the front. And colours for cards and words have a Default to go back to.',
      a: art('<path d="M22 24l16 16M38 24L22 40" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/><rect x="64" y="34" width="104" height="80" rx="4" fill="' + Y + '"/><path d="M78 54h70M78 68h52" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M174 98v10a12 12 0 0 1-12 12h-10" fill="none" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/><rect x="180" y="20" width="44" height="26" rx="9" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/><circle cx="193" cy="33" r="3" fill="' + INKC + '"/><circle cx="202" cy="33" r="3" fill="' + INKC + '"/><circle cx="211" cy="33" r="3" fill="' + INKC + '"/>') },
    { t: 'Nest: pinch, four small +, long cards kept short', d: 'Pinch with two fingers and everything in Nest gets smaller or larger; smaller, more columns fit. Every card has a small + on each side: left adds a parent in between, right a card under it. Long cards show 8 lines: a tap opens one and it stays open, Show less closes it, a double tap on empty space closes all. The Nest button sets how many lines, or Whole. Hold a card and pull it into another column to put it between two cards there.',
      a: art('<rect x="70" y="26" width="100" height="84" rx="9" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/><path d="M84 44h72M84 56h64" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M84 68h70" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round" opacity=".5"/><path d="M84 80h54" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round" opacity=".2"/><path d="M84 95l5 5 5-5" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M100 98h24" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/><rect x="6" y="46" width="42" height="40" rx="7" fill="' + SOFT + '" stroke="' + MUT + '" stroke-width="2"/><rect x="192" y="30" width="42" height="32" rx="7" fill="' + Y + '"/><rect x="192" y="74" width="42" height="32" rx="7" fill="#cfe8b5"/>' + [[70, 68], [170, 68], [120, 26], [120, 110]].map(function (q) { return '<circle cx="' + q[0] + '" cy="' + q[1] + '" r="9" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><path d="M' + (q[0] - 4) + ' ' + q[1] + 'h8M' + q[0] + ' ' + (q[1] - 4) + 'v8" stroke="' + A + '" stroke-width="2.4" stroke-linecap="round"/>'; }).join('')) },
    { t: 'Highlight in any colour', d: 'Highlight now opens the Colours card: the four highlighters first, then any colour from the wheel, your palettes, and My colours, the same ones as for cards and paper. It works in the formatting bar, the Text card and on words picked with the lasso. In the Lineage look, a swipe past the first or last column now does nothing.',
      a: art('<rect x="20" y="30" width="200" height="22" rx="5" fill="#c9a6f5"/><path d="M28 41h180M20 70h170" stroke="#2b2723" stroke-width="4" stroke-linecap="round"/><circle cx="44" cy="108" r="11" fill="#fde68a"/><circle cx="76" cy="108" r="11" fill="#bbf7d0"/><circle cx="108" cy="108" r="11" fill="#bfdbfe"/><circle cx="140" cy="108" r="11" fill="#fbcfe8"/><circle cx="172" cy="108" r="11" fill="#c9a6f5" stroke="' + A + '" stroke-width="3"/><path d="M204 101v14M197 108h14" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'In Nest, a card’s settings come when you ask', d: 'A tap on a card shows no settings any more. The new button beside its ••• brings them out, and they stay out for the next card you tap, until you put them away with the same button. As a row by the card, which stays on the screen when the card is scrolled away; or as a panel at the side, with the cards making room for it. Choose at the Nest button. Colours for cards: My colours keeps your own (+ adds one, hold one to remove it), and a tap on Paper colours switches to another palette, or one you make. The Paper tool has them too. And text that is centred or set right now stays that way when you close a note.',
      a: art('<rect x="14" y="14" width="96" height="66" rx="6" fill="#ffd3a0" stroke="' + A + '" stroke-width="3"/><path d="M26 30h66M26 43h44" stroke="#2b2723" stroke-width="4" stroke-linecap="round"/><rect x="50" y="54" width="26" height="20" rx="6" fill="rgba(0,0,0,.14)"/><path d="M55 60h8M69 60h2M55 68h2M63 68h8" stroke="#2b2723" stroke-width="2" stroke-linecap="round"/><circle cx="66" cy="60" r="2.600" fill="none" stroke="#2b2723" stroke-width="2"/><circle cx="60" cy="68" r="2.600" fill="none" stroke="#2b2723" stroke-width="2"/><path d="M86 65h.1M92 65h.1M98 65h.1" stroke="#6b645b" stroke-width="3.500" stroke-linecap="round"/><rect x="14" y="92" width="96" height="34" rx="6" fill="#ffc2d1"/><path d="M26 109h50" stroke="#2b2723" stroke-width="4" stroke-linecap="round"/><path d="M226 10H142a12 12 0 0 0-12 12v96a12 12 0 0 0 12 12h84" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M144 26h44" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M130 38h96" stroke="' + RULE + '" stroke-width="2"/><circle cx="150" cy="54" r="8" fill="' + Y + '"/><circle cx="173" cy="54" r="8" fill="#ffd3a0" stroke="' + A + '" stroke-width="3"/><circle cx="196" cy="54" r="8" fill="#bfe3ff"/><circle cx="150" cy="80" r="8" fill="#f4b6a6"/><circle cx="173" cy="80" r="8" fill="#b9d3c0"/><circle cx="196" cy="80" r="8" fill="none" stroke="' + MUT + '" stroke-width="1.600" stroke-dasharray="3 2.400"/><path d="M196 76.500v7M192.500 80h7" stroke="' + MUT + '" stroke-width="1.800"/><path d="M148 102h50M157 110h32M148 118h50" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'Pick words with the lasso', d: 'With Select, draw a loop inside a text and it takes the words in it. + adds more, from the same text or another card, − takes some out, and a tap on a word works too. The new Words button makes every loop take words, across several cards. The row that comes up copies or cuts them, moves them out as one card or a card for each line, or widens to the whole sentence or line; ••• has Collect, highlight, colour, the kind of card, and a place for the row near your thumb. Or hold the picked words and pull them onto the page or into another card.',
      a: art('<path d="M20 28h120M20 48h40M20 88h110M20 108h70" stroke="' + MUT + '" stroke-width="5" stroke-linecap="round"/><rect x="66" y="40" width="68" height="17" rx="4" fill="' + SOFT + '"/><path d="M72 48h56" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><path d="M20 68h50" stroke="' + MUT + '" stroke-width="5" stroke-linecap="round"/><rect x="58" y="34" width="84" height="29" rx="14" fill="none" stroke="' + A + '" stroke-width="2.4" stroke-dasharray="6 5"/><path d="M146 58c16 6 20 14 22 24" fill="none" stroke="' + A + '" stroke-width="2.4" stroke-dasharray="2 6" stroke-linecap="round"/><g transform="rotate(-4 185 108)"><rect x="150" y="88" width="72" height="38" rx="3" fill="' + Y + '"/><path d="M160 102h50M160 113h30" stroke="#2b2723" stroke-width="4" stroke-linecap="round"/></g>') },
    { t: 'In Nest, every card has its own settings', d: 'The button beside a card’s ••• brings them out. First what only this kind has: a sticky its colour, letters and kind, a picture Crop, Shadow and Turn, an artboard its background and size, a voice card Play and Add by voice, a link how it shows. Then what every card has: Copy look, Paste look, Duplicate, Lock. The arrow opens everything, and Arrange this row puts your favourites first. New on the page too: a colour on any paper, and Lock for text, paper and artboards; tap the padlock to open it.',
      a: art('<rect x="40" y="10" width="160" height="50" rx="6" fill="#ffd3a0" stroke="' + A + '" stroke-width="3"/><path d="M54 27h86M54 41h60" stroke="#2b2723" stroke-width="4" stroke-linecap="round"/><rect x="40" y="68" width="160" height="26" rx="9" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><circle cx="56" cy="81" r="7" fill="#ffd3a0" stroke="' + MUT + '" stroke-width="1.500"/><path d="M74 87l5-12 5 12M76 83h6" fill="none" stroke="' + INKC + '" stroke-width="2"/><path d="M96 73v16" stroke="' + RULE + '" stroke-width="2"/><rect x="106" y="75" width="9" height="9" rx="2" fill="none" stroke="' + INKC + '" stroke-width="2"/><rect x="110" y="79" width="9" height="9" rx="2" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><rect x="134" y="80" width="12" height="9" rx="2" fill="none" stroke="' + INKC + '" stroke-width="2"/><path d="M136.500 80v-3a3.500 3.500 0 0 1 7 0v3" fill="none" stroke="' + INKC + '" stroke-width="2"/><path d="M180 79l5 5 5-5" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/><rect x="40" y="102" width="160" height="28" rx="9" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><circle cx="58" cy="116" r="8" fill="' + Y + '"/><circle cx="82" cy="116" r="8" fill="#ffc2d1"/><circle cx="106" cy="116" r="8" fill="#bfe3ff"/><circle cx="130" cy="116" r="8" fill="#c8efb0"/><circle cx="154" cy="116" r="8" fill="#ffd3a0" stroke="' + A + '" stroke-width="3"/><circle cx="178" cy="116" r="8" fill="#ddd0ff"/>') },
    { t: 'Nest has a second look: Lineage', d: 'Every level of the note is a column. Tap a card: its parents and what is under it come beside it on one line, other branches get faint. Swipe sideways to go a level up or down. The Nest button switches between Cards and Lineage; there you also choose one wide column or two at once on the phone, and whether the other columns move on a tap only or as you scroll.',
      a: art('<rect x="14" y="56" width="62" height="30" rx="6" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M22 71h34" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/><g opacity=".45"><rect x="14" y="14" width="62" height="32" rx="6" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/><rect x="14" y="96" width="62" height="32" rx="6" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/></g><rect x="89" y="14" width="62" height="32" rx="6" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/><rect x="89" y="56" width="62" height="44" rx="6" fill="' + SOFT + '" stroke="' + A + '" stroke-width="3"/><path d="M98 70h42M98 81h28" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><rect x="89" y="110" width="62" height="18" rx="6" fill="' + SURF + '" stroke="' + MUT + '" stroke-width="2"/><rect x="164" y="56" width="62" height="24" rx="4" fill="' + Y + '"/><rect x="164" y="88" width="62" height="24" rx="4" fill="' + Y + '"/><rect x="164" y="14" width="62" height="32" rx="4" fill="' + Y + '" opacity=".35"/>') },
    { t: 'Tidy the page, and a map you can read', d: 'The new button beside ••• puts a cluttered page in order. Boxes: everything side by side inside its artboard. Columns: each big artboard a column, top to bottom. Cards stay as they are, artboards fit what is in them, and Undo brings it all back. Each level has its own shade and size of name. In Nest, the map on the full screen now shows where a card is and what it says while you move over it; switch to Columns to go level by level.',
      a: art('<rect x="14" y="14" width="100" height="112" rx="8" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="24" y="26" width="80" height="58" rx="5" fill="' + SOFT + '" stroke="' + MUT + '" stroke-width="2"/><rect x="32" y="36" width="28" height="18" rx="3" fill="' + Y + '"/><rect x="67" y="36" width="28" height="18" rx="3" fill="' + Y + '"/><rect x="32" y="60" width="28" height="18" rx="3" fill="' + Y + '"/><rect x="24" y="94" width="36" height="22" rx="4" fill="none" stroke="' + MUT + '" stroke-width="2"/><rect x="67" y="94" width="36" height="22" rx="4" fill="' + Y + '"/><rect x="130" y="14" width="96" height="112" rx="8" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><path d="M162 15v68M194 15v68M131 84h94" stroke="' + RULE + '" stroke-width="2"/><rect x="135" y="22" width="23" height="11" rx="3" fill="' + SOFT + '"/><rect x="135" y="39" width="23" height="11" rx="3" fill="' + RULE + '"/><rect x="167" y="22" width="23" height="11" rx="3" fill="' + RULE + '"/><rect x="167" y="39" width="23" height="11" rx="3" fill="' + SOFT + '"/><rect x="199" y="22" width="23" height="11" rx="3" fill="' + A + '"/><path d="M140 98h60M140 108h76M140 118h44" stroke="' + INKC + '" stroke-width="2.4" stroke-linecap="round"/>') },
    { t: 'Typing in Nest stays in view', d: 'When the keyboard comes up in Nest, the card you are typing in scrolls so the line stays above it and above the formatting bar. A tap on empty space now takes nothing in hand: the frame and the three + go, and a tap on a card picks it again. The Slide look is put away while a better one is made; Nest shows its cards.',
      a: art('<rect x="70" y="8" width="100" height="124" rx="10" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="80" y="20" width="80" height="20" rx="5" fill="none" stroke="' + MUT + '" stroke-width="2"/><rect x="80" y="48" width="80" height="34" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2.4"/><path d="M90 60h52M90 70h30M124 65v10" stroke="' + INKC + '" stroke-width="2.4" stroke-linecap="round"/><rect x="76" y="92" width="88" height="34" rx="6" fill="' + RULE + '"/><path d="M84 101h72M84 109h72M100 118h40" stroke="' + SURF + '" stroke-width="4" stroke-linecap="round" stroke-dasharray="5 5"/>') },
    { t: 'Nest keeps the page tidy, and the map follows your card', d: 'When a card or an artboard gets bigger in Nest, what is below and beside it on the page moves along, so nothing slides over its neighbour. Undo brings it all back. The map in Nest now marks the card you are on: drag the mark, and Nest shows each card you pass. In View only, Exit sits in the top right corner; drag it to the left one if you like.',
      a: art('<rect x="26" y="14" width="92" height="112" rx="8" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="36" y="24" width="72" height="50" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><rect x="44" y="31" width="30" height="16" rx="3" fill="' + Y + '"/><rect x="44" y="52" width="30" height="16" rx="3" fill="' + Y + '"/><rect x="36" y="92" width="72" height="26" rx="5" fill="none" stroke="' + MUT + '" stroke-width="2"/><path d="M72 78v9M68 83l4 5 4-5" fill="none" stroke="' + A + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><rect x="142" y="30" width="72" height="80" rx="8" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="154" y="40" width="22" height="15" rx="2" fill="' + Y + '"/><rect x="154" y="62" width="22" height="15" rx="2" fill="' + Y + '"/><rect x="154" y="84" width="22" height="15" rx="2" fill="' + Y + '"/><rect x="150" y="58" width="30" height="23" rx="4" fill="none" stroke="' + A + '" stroke-width="3"/><path d="M194 64v24M190 83l4 5 4-5" fill="none" stroke="' + A + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Shadows, soft edges, gradients you keep, guide lines', d: 'Pick a thing, shelf 2: Shadow and Soft edge. Drag the dot on the page to where the shadow falls, the small one to make it softer. My gradients keeps the gradients you like, under Fill and in the Colours card. Copy look (the brush) takes a thing\u2019s fill, line, shadow and soft edge: tap other things to give it to them, or pick several and Paste look. An artboard has Size (ready sizes, exact width and height) and Background in its bar. In Guides, turn on the rulers and drag guide lines out of them, or add one with a button and type its exact place; they stay with the note, and things snap to them.',
      a: art('<defs><linearGradient id="wn387" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7d07a"/><stop offset="1" stop-color="#e0763b"/></linearGradient><filter id="wn387b" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="6"/></filter></defs><rect x="0" y="0" width="240" height="12" fill="' + SURF + '"/><path d="M0 12H240M20 12V5M40 12V8M60 12V5M80 12V8M100 12V5M120 12V8M140 12V5M160 12V8M180 12V5M200 12V8M220 12V5" stroke="' + MUT + '" stroke-width="1.5" fill="none"/><rect x="42" y="46" width="84" height="66" rx="10" fill="#000" opacity=".4" filter="url(#wn387b)"/><rect x="34" y="34" width="84" height="66" rx="10" fill="url(#wn387)"/><path d="M76 66l16 16" stroke="' + A + '" stroke-width="3"/><circle cx="94" cy="84" r="7" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/><path d="M150 12V140" stroke="#1a8fb8" stroke-width="2"/><rect x="150" y="34" width="62" height="28" rx="7" fill="url(#wn387)"/><rect x="150" y="72" width="62" height="28" rx="7" fill="url(#wn387)"/><path d="M166 122c4 0 5-2 5-4a3 3 0 0 0-5-2c-1 1 0 4-1 6zM171 116l12-12" stroke="' + INKC + '" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Nest: find your way, move many, connect anything', d: 'Lineage is now called Nest. A bar shows where you are: tap a parent to go there, use the arrows to go back and forward through the cards you visited (the phone\u2019s back button does the same), or open the list of every card. When you put a card under another you stay where you are, and choose: Move here, with what is under it or only the card; Also show here, so it shows in both places; or Related, a plain line with no parent. \u2022\u2022\u2022 \u203a Select several moves, relates or deletes many cards at once. The + on a card also adds one that exists: from this note, from another note, or a part of one, under the card or above it as its parent. Connectors without an arrow now mean Related.',
      a: art('<rect x="12" y="10" width="216" height="28" rx="9" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M28 18l-6 6 6 6M42 18l6 6-6 6" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M62 24h30M106 24h30M150 24h38" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/><path d="M97 20l4 4-4 4M141 20l4 4-4 4" fill="none" stroke="' + MUT + '" stroke-width="2"/><path d="M204 19h4M204 24h4M204 29h4M212 19h8M212 24h8M212 29h8" stroke="' + INKC + '" stroke-width="2" stroke-linecap="round"/><rect x="20" y="56" width="66" height="34" rx="5" fill="#ffe680" stroke="' + A + '" stroke-width="3"/><rect x="20" y="98" width="66" height="34" rx="5" fill="#bfe3c0" stroke="' + A + '" stroke-width="3"/><circle cx="84" cy="58" r="8" fill="' + A + '"/><path d="M80 58l3 3 5-6" fill="none" stroke="#fff" stroke-width="2.2"/><circle cx="84" cy="100" r="8" fill="' + A + '"/><path d="M80 100l3 3 5-6" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M98 94h26M116 86l9 8-9 8" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><rect x="138" y="56" width="82" height="76" rx="7" fill="' + SOFT + '" stroke="' + INKC + '" stroke-width="2"/><path d="M150 70h36" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><rect x="150" y="82" width="58" height="16" rx="3" fill="#ffe680"/><rect x="150" y="104" width="58" height="16" rx="3" fill="#bfe3c0"/>') },
    { t: 'Mirror, round circles, corners you can drag', d: 'Mirror (in Guides, Pen and Vector) puts a line on the page: draw on one side and the other side draws itself, in 2 or 4 parts. Drag its lower handle to move it, the round one to turn it. In Vector, Round makes true circles and squares, From the middle draws from the centre outwards; with the S Pen, one finger of the other hand on the page does the first, two do both. Pick several shapes: drag a dot in a corner, or set one corner size for all on shelf 4. A picked shape now shows its fill beside its line colour. New text is only as wide as its words.',
      a: art('<path d="M74 26C52 26 72 44 58 54C32 70 44 104 72 112" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><path d="M82 26C104 26 84 44 98 54C124 70 112 104 84 112" fill="none" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><path d="M78 10v118" stroke="' + A + '" stroke-width="2" stroke-dasharray="6 5"/><circle cx="78" cy="10" r="6" fill="' + SURF + '" stroke="' + A + '" stroke-width="2.5"/><rect x="150" y="14" width="46" height="46" rx="2" fill="none" stroke="' + A + '" stroke-width="1.5" stroke-dasharray="4 4"/><circle cx="173" cy="37" r="22" fill="none" stroke="' + INKC + '" stroke-width="3"/><path d="M173 32v10M168 37h10" stroke="' + A + '" stroke-width="2" stroke-linecap="round"/><rect x="146" y="78" width="78" height="46" rx="13" fill="' + Y + '" stroke="' + INKC + '" stroke-width="3"/><circle cx="160" cy="92" r="4.5" fill="' + SURF + '" stroke="' + A + '" stroke-width="2.5"/><circle cx="210" cy="92" r="4.5" fill="' + SURF + '" stroke="' + A + '" stroke-width="2.5"/>') },
    { t: 'Your page as cards under cards', d: 'The Scroll / Free button beside Map now opens a list: Free, Scroll, Nest (it was called Lineage at first). Nest shows one card, its parent, the cards beside it and what is under it. Things in an artboard or on paper are Inside it; a connector makes a card Linked. Tap to type, + adds, hold and drag to reorder or put a card under another; the page changes with it and Undo works in both. Swipe sideways for the next level. A drawing tool, or \u2022\u2022\u2022 \u203a Edit on canvas, opens the card on the page. Try both looks in the same list. New on the page too: pick a part of a drawing, then Make a card.',
      a: art('<rect x="14" y="44" width="54" height="50" rx="7" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M23 58h30M23 68h22" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/><path d="M68 69h18M168 69h8M176 24v90M176 24h8M176 69h8M176 114h8" stroke="' + MUT + '" stroke-width="2" fill="none"/><rect x="86" y="14" width="80" height="26" rx="6" fill="#ffe680"/><rect x="84" y="46" width="84" height="50" rx="7" fill="' + SOFT + '" stroke="' + A + '" stroke-width="3"/><path d="M96 60h44M96 71h30" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M98 87c8-10 14 4 24-6" fill="none" stroke="#2b6cb0" stroke-width="3" stroke-linecap="round"/><rect x="86" y="103" width="80" height="24" rx="6" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="184" y="10" width="46" height="28" rx="6" fill="#cfe5ff"/><rect x="184" y="55" width="46" height="28" rx="6" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><rect x="184" y="100" width="46" height="28" rx="6" fill="#ffe680"/>') },
    { t: 'Your own pens, one tap away', d: 'Set up the Pen as you like it (brush, colour, size, every setting), then open its shelf 2, My pens, and tap Save this pen. Give it a name; from then on one tap brings it all back. Change something while you draw and the saved pen stays as it was: a small dot shows it, and a tap on the pen undoes your changes. Hold a pen to keep the new settings, rename, duplicate or remove it. Pin the shelf to keep it open, or use \u2022\u2022\u2022 \u203a Arrange to drag your favourites to the first shelf. Pens are kept on this device.',
      a: art('<rect x="52" y="12" width="104" height="116" rx="10" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><rect x="58" y="46" width="92" height="28" rx="8" fill="' + SOFT + '"/><path d="M66 34C72 18 80 42 92 24" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><path d="M67 66C73 50 80 72 91 55" fill="none" stroke="#2b6cb0" stroke-width="7" stroke-linecap="round"/><path d="M66 88H92" stroke="' + Y + '" stroke-width="13"/><path d="M79 106v14M72 113h14" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><path d="M102 30h32M102 60h26M102 88h36M102 113h30" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/><circle cx="143" cy="53" r="4" fill="' + A + '"/><rect x="164" y="12" width="26" height="116" rx="9" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><circle cx="177" cy="60" r="6" fill="#2b6cb0"/><path d="M171 30C174 22 178 36 183 26" fill="none" stroke="' + INKC + '" stroke-width="2" stroke-linecap="round"/><path d="M180 88l-5 4 5 4" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'A new map of the page', d: 'The Map button opens a small live map in the corner. The frame is your screen: drag it and the page moves with it, or tap anywhere to go there; your zoom stays as it is. Pinch the map to zoom it, and move it with two fingers; a button at its top shows the whole page again. Drag the map by its name, and pull the curve at its corner to resize it. The button with four corners fills the screen: headings and sticky notes can be read, a tap takes you there, and below is a row of headings and artboards to jump to.',
      a: art('<g transform="translate(40 0)"><rect x="8" y="10" width="144" height="120" rx="12" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M20 24h26M122 20l8 8M130 20l-8 8M102 20h5M102 20v5M113 28h-5M113 28v-5" stroke="' + MUT + '" stroke-width="2.5" stroke-linecap="round" fill="none"/><path d="M8 38h144" stroke="' + MUT + '" stroke-width="1"/><path d="M22 50h24M22 57h18M112 52h26M112 59h20M96 110h28M96 117h20" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><rect x="22" y="78" width="16" height="13" rx="2" fill="#ffe680"/><rect x="120" y="76" width="16" height="13" rx="2" fill="#cfe5ff"/><path d="M22 112c10-14 18 10 30-6M62 58c8-12 16 12 24 0" fill="none" stroke="' + INKC + '" stroke-width="2" stroke-linecap="round"/><rect x="54" y="66" width="50" height="38" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="3"/><path d="M72 85h14M79 78v14" stroke="' + A + '" stroke-width="2.5" stroke-linecap="round"/></g>') },
    { t: 'Your open notes in a list, and View only', d: 'The number after the back arrow opens a list of your open notes: the eye shows a note without leaving this one, \u00d7 closes it, and at the foot are Open a note, Close all and Reopen. The pin keeps a note as a tab: With this note (the two show each other) or Always. Settings \u203a Look \u203a Open notes brings the strip of tabs back. View only, in the zoom menu, hides every button so you can just look: move, zoom and turn. Shake the phone to start it and again to leave; a shake no longer switches Scroll and Free, that button does.',
      a: art('<circle cx="24" cy="20" r="10" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M27 15l-5 5 5 5" fill="none" stroke="' + INKC + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M42 12v16" stroke="' + MUT + '" stroke-width="2"/><rect x="50" y="10" width="34" height="20" rx="10" fill="' + SOFT + '"/><text x="67" y="25" text-anchor="middle" font-size="13" font-weight="700" fill="' + A + '">4</text><rect x="14" y="38" width="126" height="90" rx="10" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><rect x="19" y="43" width="116" height="22" rx="6" fill="' + SOFT + '"/><path d="M28 54h40M28 78h48M28 101h34" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/><path d="M122 50l8 8M130 50l-8 8M122 74l8 8M130 74l-8 8M122 97l8 8M130 97l-8 8" stroke="' + MUT + '" stroke-width="2" stroke-linecap="round"/><path d="M102 72h8l-1 6 3 3h-12l3-3ZM106 81v6" fill="' + A + '" stroke="' + A + '" stroke-width="1.500"/><rect x="160" y="12" width="64" height="116" rx="10" fill="' + Y + '" opacity=".35"/><rect x="160" y="12" width="64" height="116" rx="10" fill="none" stroke="' + INKC + '" stroke-width="2"/><path d="M170 52c10-20 18 16 28-2s12-8 18 4" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/><rect x="174" y="108" width="36" height="13" rx="6.500" fill="' + INKC + '"/>') },
    { t: 'What you pick has shelves too', d: 'The bar of a picked thing is now one slim row: Colour, Duplicate, Delete, Collective. Its arrows open the rest, sorted: Colour and line, Place and size, Shapes and paths, Keep and send. Most buttons are one tap now, with no smaller bar to open and close. The open shelf goes to the side away from the thing, so you see what changes. Hold a button for its name, hold an arrow to look, pin a shelf to keep it, pull a corner to resize. \u2022\u2022\u2022 has Arrange and Reset, and can keep the shelves beside the tools instead.',
      a: art('<rect x="30" y="70" width="180" height="26" rx="10" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><circle cx="46" cy="83" r="6" fill="' + A + '"/><rect x="60" y="77" width="11" height="11" rx="3" fill="none" stroke="' + INKC + '" stroke-width="2"/><path d="M82 78h10M84 78l1 11h6l1-11" fill="none" stroke="' + INKC + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M108 74v18" stroke="' + RULE + '" stroke-width="2"/><rect x="138" y="73" width="20" height="20" rx="6" fill="' + SOFT + '"/><path d="M121 86l5-5 5 5M143 86l5-5 5 5M165 86l5-5 5 5M187 86l5-5 5 5" fill="none" stroke="' + A + '" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"/><rect x="96" y="14" width="114" height="50" rx="10" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><path d="M106 28h30M146 28h30M106 40h18M134 40h18M162 40h18M106 52h60" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><path d="M70 106c14-10 34-8 40 6s-8 20-22 18-32-12-18-24Z" fill="' + Y + '"/><rect x="58" y="101" width="60" height="33" rx="3" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="4 3"/>') },
    { t: 'Shelves: your tools beside the page, not over it', d: 'A tool now opens one narrow shelf with what you use most; the arrows at its foot open the rest, one at a time. Hold an arrow to look, pin a shelf to keep it. When you start a line, a shelf that isn\u2019t pinned closes. Hold a button for its name; drag a slider button up or down, or tap it. Drag a shelf by its name to put it below or on the other side, pull its corner to resize it, and \u2022\u2022\u2022 \u203a Arrange moves the buttons about. While you type on a phone, the Text shelf lies just above the keys. The bar of picked things stays where it is while you move them. Every colour button opens the Colours card. The old palettes are in Settings \u203a Look \u203a Palette.',
      a: art('<rect x="26" y="18" width="24" height="104" rx="12" fill="' + INKC + '"/><rect x="56" y="18" width="28" height="104" rx="9" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2"/><rect x="60" y="23" width="20" height="18" rx="5" fill="' + SOFT + '"/><circle cx="70" cy="52" r="6" fill="' + A + '"/><circle cx="70" cy="71" r="3.500" fill="' + INKC + '"/><path d="M61 83h18" stroke="' + RULE + '" stroke-width="2"/><path d="M67 91l5 4-5 4M67 105l5 4-5 4" fill="none" stroke="' + A + '" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"/><rect x="90" y="18" width="50" height="60" rx="9" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="2" stroke-dasharray="5 4"/><path d="M98 36h34M98 50h34M98 64h20" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><path d="M112 112C134 78 154 124 172 92S204 70 216 46" fill="none" stroke="' + A + '" stroke-width="5" stroke-linecap="round"/>') },
    { t: 'Quicker back to your notes', d: 'Going back from a note, opening a folder and starting the app are much quicker when you have thousands of notes. The list shows at once and the little page pictures fill in a moment later, those on the screen first. Nothing looks or works differently otherwise.',
      a: art('<rect x="34" y="22" width="78" height="96" rx="10" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="128" y="22" width="78" height="60" rx="10" fill="' + SURF + '" stroke="' + RULE + '" stroke-width="2"/><rect x="128" y="92" width="78" height="26" rx="10" fill="' + SOFT + '"/><path d="M44 96 C56 60 70 70 78 84 S96 100 102 58" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M44 38h40M138 38h50M138 52h36" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/><path d="M186 70l-18 0M174 62l-8 8 8 8" fill="none" stroke="' + A + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Nudge grabs and pulls, pinch stays under your fingers', d: 'Nudge now holds what is under its circle when you touch down and it follows your pen all the way, in a round bend; another part of the same line close by stays put. Pinch and twist keep the page exactly under your fingers. In Vector \u203a Nodes a small bar stands beside the picked nodes. Paper: double tap empty space to add one, drag its name to move it. The tool rail turns into two columns when its tools don\u2019t fit, buttons are bigger on touch screens, and Settings has \u2715 and the names of its parts at the top. Hold a button on the bar of picked things to see its name.',
      a: art('<path d="M24 100 H84 C104 100 104 44 122 44 S140 100 160 100 H216" fill="none" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><path d="M24 118 H216" fill="none" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><circle cx="122" cy="44" r="26" fill="none" stroke="' + MUT + '" stroke-width="1.5" stroke-dasharray="4 3"/><path d="M122 92 V62 M115 69 L122 61 L129 69" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Width in Nudge, tabs tucked away, your own text menu', d: 'Nudge has a third chip, Width: rub along a line to make it Thicker or Thinner just there, or tap a line for a shape (Taper, Thin start, Thin end, Swell, Pinch, Even). It works on pen lines and vector paths. Tabs now start hidden as a small pill (count, +, Close all); tap the count to show them and \u2303 to hide them again. Settings \u203a Look also has Full screen for this device, and a trial: Serendipity\u2019s own text menu (Cut, Copy, Paste, Select all, \u22ee Share, Search, Translate, Collect, Link) with Android\u2019s own hidden.',
      a: art('<path d="M30 92 C70 60 100 60 130 80 S190 110 214 60" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><path d="M96 66 C110 62 122 68 134 78" fill="none" stroke="' + A + '" stroke-width="12" stroke-linecap="round"/><circle cx="116" cy="70" r="22" fill="none" stroke="' + MUT + '" stroke-width="1.5" stroke-dasharray="4 3"/>' +
        '<rect x="150" y="14" width="76" height="26" rx="13" fill="' + SURF + '" stroke="' + RULE + '"/><text x="162" y="32" font-size="13" fill="' + INKC + '">\u29C9 3  +  \u00D7</text>') },
    { t: 'One tap opens a tool\u2019s whole palette', d: 'Tap a tool once: its sub-tools are on top and its settings sit in tabs underneath, in one palette that stays open while you draw. Tap \u2009i\u2009 for the help text (or hover with the pen), \u25be to fold it down to the sub-tools, and the tool again to close it. Settings \u203a Look \u203a Palette has three to try: Beside the tools, a Sheet along the bottom of a phone, or a Slim bar whose groups pop up from it (or As before).',
      a: art('<rect x="30" y="20" width="26" height="100" rx="13" fill="' + INKC + '"/><rect x="66" y="20" width="140" height="100" rx="12" fill="none" stroke="' + INKC + '" stroke-width="2.5"/><rect x="76" y="30" width="34" height="16" rx="5" fill="' + A + '"/><rect x="114" y="30" width="34" height="16" rx="5" fill="' + SOFT + '"/><rect x="152" y="30" width="34" height="16" rx="5" fill="' + SOFT + '"/>' +
        '<path d="M66 58h140" stroke="' + INKC + '" stroke-width="1.5"/><rect x="76" y="66" width="40" height="14" rx="7" fill="' + INKC + '"/><rect x="120" y="66" width="40" height="14" rx="7" fill="none" stroke="' + INKC + '" stroke-width="1.5"/><circle cx="190" cy="73" r="8" fill="none" stroke="' + A + '" stroke-width="2"/><text x="187" y="78" font-size="12" font-family="serif" font-weight="700" fill="' + A + '">i</text><path d="M78 96h110M78 108h80" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round" opacity=".5"/>') },
    { t: 'Fixes: curves, the board, messages and small buttons', d: 'To curve follows your line without spikes, and one Undo brings back a whole rub. Big boards open sooner. A new sticky lands where you can see it, a note\u2019s title opens clear of the workspace row, and nested artboard names no longer overlap. Messages fit the screen and keep clear of open menus; Voice says when no key is added. Small buttons (tab \u00d7, folder arrows, checklist boxes and more) are easier to hit, and tabs keep + and Close all in view. A pinch on an embedded note zooms the page only.',
      a: art('<path d="M30 100 C60 30 100 40 120 75 S170 120 210 40" fill="none" stroke="' + INKC + '" stroke-width="6" stroke-linecap="round"/><circle cx="60" cy="52" r="22" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-dasharray="5 4"/><path d="M150 105l14 14 30-32" fill="none" stroke="' + A + '" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'Tables, and raised and lowered letters, in text boxes', d: 'While typing in a text box, the table button (in the formatting bar, and Table in the Text card) adds a table: pick its size; the first row is its heading row. Inside a table the same button adds a row above or below, a column left or right, or deletes a row, a column or the table; Tab goes to the next cell, Enter starts a new line in the same cell. Tables you had already (shown as one line like ⟦table 1⟧ until now) open as real tables. x² and x₂ raise or lower the letters picked, for m², H₂O or footnote marks.',
      a: art('<rect x="30" y="30" width="120" height="80" rx="4" fill="none" stroke="' + INKC + '" stroke-width="2.5"/><rect x="30" y="30" width="120" height="22" fill="' + SOFT + '" stroke="' + INKC + '" stroke-width="2.5"/><path d="M70 30v80M110 30v80M30 80h120" stroke="' + INKC + '" stroke-width="2"/>' +
        '<text x="168" y="70" font-size="28" fill="' + INKC + '">x</text><text x="185" y="56" font-size="16" fill="' + A + '">2</text><text x="168" y="108" font-size="28" fill="' + INKC + '">x</text><text x="185" y="116" font-size="16" fill="' + A + '">2</text>') },
    { t: 'Change one part of a shape, and outlines back to text', d: 'Select a live shape (Combine shapes › Keep parts), then tap it again, or Combine shapes › Edit a part: the part under your tap is picked while the shape stays live. Move, resize, turn or distort it, recolour it, change its stroke and fill or its shape settings, edit its nodes (Vector › Nodes), move it up or down in the shape, take it out or delete it; The whole shape picks the shape again. Text art turned into outlines now remembers its text: Select the outlines › Back to text, and they are Text art again where they are now, turned and sized as you left them.',
      a: art('<path d="M40 30h90v80H40z" fill="' + A + '" fill-opacity=".8"/><circle cx="110" cy="70" r="26" fill="#fff"/><rect x="80" y="40" width="60" height="60" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-dasharray="5 4"/>' +
        '<text x="150" y="80" font-size="30" font-family="serif" fill="' + INKC + '">Aa</text><path d="M152 100h50" stroke="' + A + '" stroke-width="3" stroke-dasharray="4 4"/>') },
    { t: 'A shape as one fill, Link on the Text card, old recordings tidied', d: 'Select a live shape (Combine shapes › Keep parts) › Combine shapes › Make it a fill: the shape as it looks now becomes one plain fill in its colour or pattern, holes kept. The Text card now has Link and Picture too. Settings › Voice notes › Recording › Delete recordings from Drive after 30 days, 90 days or a year (Never by default): recordings made on this device go to Drive’s trash; the words on the cards stay.',
      a: art('<path d="M40 30h90v80H40z" fill="' + A + '" fill-opacity=".8"/><circle cx="72" cy="66" r="20" fill="#fff"/><path d="M150 60h60M150 80h40" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M150 100h50" stroke="' + A + '" stroke-width="3" stroke-dasharray="4 4"/>') },
    { t: 'Quicker saves, fills that show as you draw, tilt spacing', d: 'Busy drawings save much faster while you draw: the copy on this device now writes only the part a stroke changed (the whole note is written when you close it or switch apps). A Fill shape with a pattern shows its pattern as you draw it, on slower tablets too, and moving the page with the navigator open no longer stutters. Your own pen tips have a new switch, Spacing follows tilt: hold the pen upright for close stamps, tilt it for wider gaps.',
      a: art('<path d="M30 60h180" stroke="' + INKC + '" stroke-width="12" stroke-dasharray="3 4" stroke-linecap="round"/><path d="M30 100h180" stroke="' + A + '" stroke-width="12" stroke-dasharray="3 14" stroke-linecap="round"/>' +
        '<path d="M150 20l20 30M178 74l26 14" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round" fill="none"/>') },
    { t: 'Offset, outline, text on a path, gradients, SVG in and out', d: 'Select › Offset, outline: Make offset path draws a new path a set distance outside (above 0) or inside (below 0), with round, mitre or bevel corners; an open line gets the outline round it. Outline the stroke turns a stroke into a filled path of the same shape, width along and dashes included. Pick a Text art and a line or path, then Text on a path: the letters follow it (Along, Lift, Other side, Show the path, Release). Stroke and fill: Linear and Radial gradients for the fill and the stroke (two or three colours, angle, swap, fade to clear). Bring in an SVG (Add, the note\'s menu, the Vector card, or paste SVG code): its shapes become vector paths. Save as an SVG file: the picked things (Select) or the whole drawing (the note\'s menu, the Vector card).',
      a: art('<defs><linearGradient id="wn369" x1="0" x2="1"><stop offset="0" stop-color="' + A + '"/><stop offset="1" stop-color="#2b6cb0"/></linearGradient></defs><rect x="36" y="34" width="80" height="70" rx="6" fill="url(#wn369)"/><rect x="26" y="24" width="100" height="90" rx="16" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="5 4"/>' +
        '<path id="wnp" d="M140 100c20-50 60-50 80 0" fill="none" stroke="' + INKC + '" stroke-width="2" stroke-opacity=".35"/><text font-size="14" fill="' + INKC + '"><textPath href="#wnp">on a path</textPath></text>') },
    { t: 'Join, Cut out, Overlap, Exclude as paths; snapping; line up nodes', d: 'Select two or more lines, vector paths or fills, then Combine shapes › As a path: Join, Cut out, Overlap or Exclude make one vector path from their real outlines (its nodes edit like any path; holes and pieces stay part of it, Separate splits them). Keep parts makes the live shapes as before, and a live shape has Make it a path. Snapping (the Snap button beside the Vector and Select tools, and in their cards): points, shapes and moved things land on nodes, edges, centres, the page\'s grid and the guides. Vector › Nodes: line up or spread the picked nodes; Align › To its artboard. Rubbing out part of a fill leaves one clean outline (no hairlines).',
      a: art('<rect x="40" y="30" width="90" height="80" rx="4" fill="' + A + '" fill-opacity=".35" stroke="' + A + '" stroke-width="4"/><circle cx="85" cy="70" r="22" fill="#fff" stroke="' + A + '" stroke-width="4"/>' +
        '<path d="M150 40h50M150 70h50M150 100h50" stroke="' + INKC + '" stroke-width="3" stroke-dasharray="5 5"/><rect x="170" y="60" width="20" height="20" fill="none" stroke="#e0457b" stroke-width="3"/>') },
    { t: 'One tool for curves and nodes', d: 'The Curve tool is now part of the Vector tool. Vector › Curve makes every kind (Line, Catmull-Rom, Bézier, B-spline, NURBS, T-spline) by placing points or tracing over a sketch; Bézier places nodes as the Pen did (tap for a sharp node, drag for a smooth one). Vector › Nodes edits every kind: Bézier by its nodes and handles, the others by their points, keeping their kind (pick several, box them, move, delete, add, Break, Join, Close, change the kind, a point\'s pull). Stroke and fill works on every kind. Settings › Tools › Separate Curve tool brings the old one back. Also: feedback pictures arrive again from slower tablets, a note no longer reopens after it is saved (the selection stays), and pictures keep up to 4000 px.',
      a: art('<path d="M30 110 C60 40 100 40 120 80 S170 120 200 40" fill="none" stroke="' + INKC + '" stroke-width="6" stroke-linecap="round"/>' +
        '<path d="M60 58 L30 110 M120 80 L100 40 M170 120 L120 80" stroke="' + A + '" stroke-width="2.5" stroke-dasharray="6 5" fill="none"/>' +
        '<circle cx="30" cy="110" r="8" fill="' + A + '"/><circle cx="120" cy="80" r="8" fill="#fff" stroke="' + A + '" stroke-width="4"/><circle cx="200" cy="40" r="8" fill="#fff" stroke="' + A + '" stroke-width="4"/>' +
        '<rect x="54" y="52" width="12" height="12" fill="#fff" stroke="' + A + '" stroke-width="3"/><rect x="94" y="34" width="12" height="12" fill="#fff" stroke="' + A + '" stroke-width="3"/><rect x="164" y="114" width="12" height="12" fill="#fff" stroke="' + A + '" stroke-width="3"/>') },
    { t: 'Vector: stroke, fill and live shapes', d: 'Vector paths now have an exact stroke and a fill, set apart: the stroke\'s width, ends (round, flat, square), corners (round, mitre, bevel), dashes, and its width along the path (taper, swell, pinch, or your own start, middle and end); the fill\'s colour and opacity. The Vector tool also draws a Rectangle, an Ellipse, a Polygon and a Star by dragging; they stay editable by their settings: corner size and kind (each corner of a rectangle too), sides, points and inner size, a pie, chord or arc. Size and place takes exact X, Y, width, height and angle. All of it is in the Vector card, and on the selection bar for picked things. New paths take the exact look; Pen brush in the card brings back the old one.',
      a: art('<path d="M36 112 C60 30 110 30 120 70 S170 120 200 40" fill="none" stroke="' + INKC + '" stroke-width="7" stroke-linecap="round" stroke-dasharray="16 12"/>' +
        '<rect x="44" y="34" width="70" height="56" rx="14" fill="' + A + '" fill-opacity=".35" stroke="' + A + '" stroke-width="4"/>' +
        '<path d="M170 54l7 15 16 2-12 11 3 16-14-8-14 8 3-16-12-11 16-2z" fill="' + SOFT + '" stroke="' + INKC + '" stroke-width="3" stroke-linejoin="round"/>') },
    { t: 'Masks', d: 'Select a line, a vector path or a fill together with the things that should show through it, tap Mask on the selection bar and tap the shape to clip by: they show only inside it, on any layer. They stay editable: tap one inside to move, recolour, Replace or erase it, or bring it forward and back among the others. Tap the shape to pick the whole mask: its card shows what is inside (tap one to edit it), Show the shape, Only the shape (move it over what is inside) and Release. A mask can go inside another mask. An artboard or a paper can clip what is on it too: pick it and tap Clip contents.',
      a: art('<defs><clipPath id="wnMk"><circle cx="120" cy="72" r="46"/></clipPath></defs><g clip-path="url(#wnMk)"><rect x="60" y="20" width="80" height="70" fill="' + A + '"/><rect x="112" y="60" width="80" height="70" fill="' + INKC + '" opacity=".75"/></g>' +
        '<rect x="60" y="20" width="80" height="70" fill="none" stroke="' + RULE + '" stroke-dasharray="4 4"/><rect x="112" y="60" width="80" height="70" fill="none" stroke="' + RULE + '" stroke-dasharray="4 4"/><circle cx="120" cy="72" r="46" fill="none" stroke="' + A + '" stroke-width="3"/>') },
    { t: 'A Vector tool', d: 'Draw, next to Curve: a Vector tool with a Pen and Nodes, like Affinity\'s. Pen: tap for a sharp node, drag for a smooth one (the drag pulls out its handles); tap the first node to close the path, the last one or Finish to stop. Nodes: tap a path, tap a node (hold to add more, or drag a box round several), drag nodes and handles, tap the path to add a node or drag it to bend it; the card makes nodes sharp, smooth or symmetric, sides straight or curved, and has Delete, Break, Join and Close. Nothing joins by itself any more, in the Curve tool too, and a line joined to a curve keeps both shapes. Select › To vector path turns a curve or a pen line into one.',
      a: art('<path d="M40 112L84 52C100 30 140 30 156 52L196 104" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><path d="M60 40L108 64" stroke="' + A + '" stroke-width="1.5"/><circle cx="60" cy="40" r="5" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><circle cx="108" cy="64" r="5" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/>' +
        '<path d="M40 104l8 8-8 8-8-8z" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><circle cx="84" cy="52" r="7" fill="' + A + '"/><path d="M196 96l8 8-8 8-8-8z" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/>' +
        '<g transform="translate(196 22)"><path d="M12 3l6 9.5L15 20H9l-3-7.5z" fill="' + SURF + '" stroke="' + INKC + '" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 3v7.4" stroke="' + INKC + '" stroke-width="1.8"/><circle cx="12" cy="12" r="1.6" fill="' + INKC + '"/></g>') },
    { t: 'Paper is an artboard; text turns', d: 'A sticky, card, sheet or cardboard is now an artboard with a paper look: what you draw, type or drop on it, or drag onto it, belongs to it and moves with it; putting paper under things already there doesn\'t take them in. Making or resizing an artboard over things takes them in. Tap a paper (or loop all the way round it) to pick it with everything on it; tap an artboard\'s outline or name to pick it. Connect joins artboards too. In Select, the turn handle now turns text boxes, and you can type in them turned.',
      a: art('<rect x="40" y="24" width="120" height="96" rx="4" fill="#f7e27a" stroke="' + RULE + '"/><path d="M56 48h60M56 62h46" stroke="#2b2723" stroke-width="3" stroke-linecap="round"/><path d="M66 92c10-14 22-14 32 0s22 14 32 0" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="40" y="10" width="34" height="11" rx="3" fill="' + A + '"/><g transform="rotate(-14 196 74)"><rect x="168" y="56" width="62" height="36" rx="5" fill="' + SURF + '" stroke="' + A + '" stroke-width="1.5"/><path d="M178 70h40M178 80h28" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/></g>') },
    { t: 'Tool names on touch, Audio only, and how the app is used', d: 'Tap a tool and its name shows beside it for a moment (Settings › Tool names). The tool rail no longer jumps when you pick Text art, its grip shows on the phone, and bars snap to the edges and the middle. Voice has Audio only: record, with no words; Transcribe can write it later. Settings › Usage shows the counts the app keeps on this device (never what you write or draw) and can turn them off.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="30" y="28" width="26" height="84" rx="13" fill="' + SOFT + '" stroke="' + RULE + '"/><path d="M36 22h14" stroke="' + A + '" stroke-width="3" stroke-linecap="round" opacity=".8"/>' +
        '<circle cx="43" cy="48" r="6" fill="' + A + '"/><circle cx="43" cy="70" r="5" fill="' + MUT + '"/><circle cx="43" cy="92" r="5" fill="' + MUT + '"/><rect x="62" y="40" width="54" height="16" rx="8" fill="' + SURF + '" stroke="' + A + '"/><path d="M72 48h34" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="132" y="70" width="72" height="30" rx="15" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M148 85v0m8-6v12m8-9v6m8-10v14m8-8v2" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'Recent, Close all tabs and feedback fixes', d: 'The folder drawer has Recent, above All notes: the notes you opened or edited last, with the folders you were in. Close all tabs is on the tab strip and in the Open tabs pictures (Undo brings them back), and the feedback button now stays on top there. Picking a text box with Select and choosing a colour recolours all its text. The highlight and colour pop-ups show round swatches. Picked words no longer hide their own colour, and the line you type stays above the formatting bar. The feedback picture drops picked words, keyboard and pop-ups first (and its bar can move to the bottom). A note with only a grid, or a texture, shows it faintly on its tile.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/>' +
        '<rect x="16" y="18" width="70" height="104" rx="8" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M28 40h46M28 58h46M28 76h30" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><circle cx="40" cy="100" r="8" fill="none" stroke="' + A + '" stroke-width="2.4"/><path d="M40 95v5l3 2" stroke="' + A + '" stroke-width="2" fill="none" stroke-linecap="round"/>' +
        '<rect x="100" y="24" width="52" height="22" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="156" y="24" width="52" height="22" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M190 30l10 10m0-10l-10 10" stroke="' + A + '" stroke-width="2.4" stroke-linecap="round"/>' +
        '<circle cx="120" cy="92" r="9" fill="' + Y + '"/><circle cx="148" cy="92" r="9" fill="' + SOFT + '"/><circle cx="176" cy="92" r="9" fill="' + A + '"/>') },
    { t: 'Paper, cards and Select: fixes', d: 'Stickies, cards, sheets and cardboard now get taller and shorter by the bottom, top and corner handles (not just wider), and can be picked with Select, tap or lasso, even when empty. Duplicate copies the whole card (kind, colour, size). A long press on a card with Text, Paper or Hand starts typing there; double tap still works. Cards can go above the title. A lone Curve point goes when you leave the tool, and its end markers go with it. Flip and Turn 90° have their own button beside Arrange.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/>' +
        '<rect x="70" y="26" width="100" height="88" rx="4" fill="' + Y + '"/><rect x="66" y="22" width="108" height="96" rx="3" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="5 3"/>' +
        '<rect x="112" y="116" width="16" height="6" rx="3" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="62" y="64" width="6" height="16" rx="3" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="172" y="64" width="6" height="16" rx="3" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/>' +
        '<path d="M120 134v-10m-5 4l5 6 5-6" stroke="' + A + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>') },
    { t: 'Collect: passages from several cards into one', d: 'While typing in a card, pick some words and tap ＋ Collect (on the formatting bar, or in the Text card). Do the same in other cards, even in other notes: the bar at the bottom counts them (↶ takes the last one out, × clears). Make card puts them, in the order you collected them, into one new card beside the cards they came from, and under each passage is a small link back to its card: tap it to bring that card into the middle of the screen.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/>' +
        '<rect x="14" y="16" width="86" height="44" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M24 32h22" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><rect x="48" y="27" width="40" height="10" rx="2" fill="' + Y + '"/><path d="M24 46h46" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="14" y="78" width="86" height="44" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="22" y="89" width="34" height="10" rx="2" fill="' + Y + '"/><path d="M60 94h28M24 108h40" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M106 70h18m-7-7l7 7-7 7" stroke="' + A + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
        '<rect x="132" y="22" width="94" height="96" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="142" y="34" width="40" height="10" rx="2" fill="' + Y + '"/><path d="M142 54h52" stroke="' + A + '" stroke-width="2" stroke-dasharray="3 2"/><rect x="142" y="70" width="34" height="10" rx="2" fill="' + Y + '"/><path d="M142 90h52" stroke="' + A + '" stroke-width="2" stroke-dasharray="3 2"/>') },
    { t: 'Cards keep every recording; copy and combine cards', d: 'A card you add to by voice (or transcribe a clip into) now keeps every recording it has: ▶ plays them one after another, and the slider runs over all of them. Pick several cards with Select and the bar has two new buttons: Copy text copies their words as one piece, in reading order (each column top to bottom, then the next), and Combine makes them one card, beside them or in their place, with all their recordings and their connectors. Also: a card written just after Finish now plays its part too, and Undo no longer takes ▶ away from cards.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/>' +
        '<rect x="16" y="20" width="80" height="40" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M26 34h50M26 46h34" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="16" y="78" width="80" height="40" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M26 92h44M26 104h28" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M104 70h24m-8-8l8 8-8 8" stroke="' + A + '" stroke-width="3" fill="none" stroke-linecap="round"/>' +
        '<rect x="138" y="30" width="88" height="80" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M148 46h60M148 58h40M148 74h54M148 86h30" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><text x="188" y="104" font-size="11" fill="' + A + '">▶ 1/2</text>') },
    { t: 'Voice and Transcribe cards, text tools, colour pickers', d: 'Voice opens its own card now, like Text and Colours: Add to a card (tap a card and talk into it), Tap a spot (a new card where you tap) and ?. With a card picked or being typed in, Voice records into it at once. Phone speech tries three ways to keep the recording and remembers the one that works on your phone (Settings › Voice notes shows it). New in Talk: Transcribe writes a sound clip already on the page as cards, beside it or into a card, and ▶ on each plays its part. The Text card is just text tools now, Character and Paragraph (Paper is in the Paper tool). The Colours card has a colour wheel, a square and sliders right in it, with the hex code, and a real eyedropper. Opening one card closes the other.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/>' +
        '<circle cx="54" cy="70" r="40" fill="none" stroke="url(#wnHue)" stroke-width="12"/><defs><linearGradient id="wnHue" x1="0" x2="1"><stop offset="0" stop-color="#e53935"/><stop offset=".33" stop-color="#43a047"/><stop offset=".66" stop-color="#1e88e5"/><stop offset="1" stop-color="#d81b60"/></linearGradient></defs>' +
        '<rect x="38" y="54" width="32" height="32" rx="3" fill="' + A + '" opacity=".8"/>' +
        '<rect x="112" y="18" width="112" height="50" rx="8" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M122 34h70M122 46h54" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/><circle cx="210" cy="56" r="7" fill="none" stroke="' + A + '" stroke-width="2"/><path d="M208 53v6l5-3z" fill="' + A + '"/>' +
        '<rect x="112" y="80" width="112" height="40" rx="8" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M122 100h4M130 92v16M136 88v24M142 95v10M148 90v20M154 96v8" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><text x="164" y="104" font-size="13" fill="' + INKC + '">♪ clip</text>') },
    { t: 'Voice notes: one card per recording, and ▶ with Phone speech', d: 'A recording now writes into one card: pauses no longer cut it up. Say “agla point” or tap New card for the next one (Settings › Voice notes › Cards can bring back a new card after a pause). The Voice tool’s choices sit beside it like every other tool: Empty part, Tap a spot (tap a card to add to it; you can type into it too) and ? for how it works. Phone speech now keeps the recording as well, where the phone lets it share the microphone, so ▶ works with it; ▶ opens a small player under the card with pause and a slider over just that card’s part.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/><rect x="8" y="30" width="26" height="80" rx="13" fill="#26272b"/><rect x="12" y="78" width="18" height="18" rx="9" fill="' + A + '"/>' +
        '<rect x="40" y="70" width="44" height="54" rx="12" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M48 82h28M48 94h28" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><text x="58" y="116" font-size="11" fill="' + MUT + '">?</text>' +
        '<rect x="100" y="18" width="124" height="70" rx="2" fill="#fffefa" stroke="' + RULE + '"/><path d="M100 19h124" stroke="#e08074" stroke-width="3"/><path d="M110 36h100M110 50h100M110 64h64" stroke="#2b2723" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="104" y="96" width="116" height="24" rx="12" fill="#fffefa" stroke="' + RULE + '"/><circle cx="117" cy="108" r="8" fill="' + SOFT + '"/><path d="M114 104v8M120 104v8" stroke="' + A + '" stroke-width="2.5"/><path d="M130 108h52" stroke="' + RULE + '" stroke-width="4" stroke-linecap="round"/><path d="M130 108h28" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/><circle cx="158" cy="108" r="5" fill="' + A + '"/><text x="188" y="112" font-size="9" fill="#6b645b">0:04</text>') },
    { t: 'Workspaces at the top, just tools on the side', d: 'In the Workspaces layout the Write, Draw, Board, Talk and All buttons now sit in a row at the top, under the tabs, and the rail on the left holds only the tools of the workspace you are in (Hand and Select are in every one). Talk is now just Voice. Board is Paper, Artboard, Connect and Image, without Text, Pen, Erase or the Colours button; those are in Write, Draw and All tools, so nothing is lost.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/><rect x="10" y="10" width="128" height="28" rx="14" fill="#26272b"/>' +
        ['#2b6cb0', '#d9822b', '#2f855a', '#b83280', '#7e57c2'].map(function (c, i) { return '<rect x="' + (18 + i * 23) + '" y="16" width="18" height="16" rx="5" fill="' + c + '" opacity="' + (i === 2 ? 1 : .55) + '"/>'; }).join('') +
        '<rect x="10" y="48" width="28" height="84" rx="14" fill="#26272b"/>' + [0, 1, 2, 3].map(function (i) { return '<rect x="17" y="' + (56 + i * 18) + '" width="14" height="12" rx="4" fill="' + (i ? '#fff' : A) + '" opacity="' + (i ? .7 : 1) + '"/>'; }).join('') +
        '<rect x="70" y="56" width="70" height="44" rx="3" fill="#fff4b8" stroke="' + RULE + '"/><rect x="156" y="66" width="62" height="40" rx="3" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M140 78h16" stroke="' + INKC + '" stroke-width="2.5"/>') },
    { t: '+ makes a text note or a voice note', d: 'Like Keep, the + on the notes screen now opens a short menu: Voice note starts talking into a new note, Text note opens a new note as before. The separate microphone button is gone; tap outside the menu to close it. Also: on a phone, a swipe in from the very edge of the screen is left to Android’s back gesture and no longer moves the page; and a folder always shows a New folder tile, even before it has folders inside.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/>' +
        '<rect x="92" y="18" width="128" height="30" rx="10" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="110" cy="33" r="6" fill="none" stroke="' + INKC + '" stroke-width="2.5"/><path d="M124 33h76" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="112" y="56" width="108" height="30" rx="10" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M124 64h12M130 64v14" stroke="' + INKC + '" stroke-width="2.5" stroke-linecap="round"/><path d="M146 71h56" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="180" y="94" width="40" height="40" rx="12" fill="' + Y + '"/><path d="M193 107l14 14M207 107l-14 14" stroke="#1b1b1f" stroke-width="3.5" stroke-linecap="round"/>') },
    { t: 'Voice notes on the page, and a button for each workspace', d: 'Recording a voice note no longer covers the screen: a bar at the bottom of the page (in your look, light or grey) shows the time, the engine and what it has used, with Pause, New card, New column, New recording, Pocket lock and Finish, and the cards appear on the page as you speak. On a phone it starts with Big buttons for walking; Small bar and Hide are on it (a pill at the top brings it back). ▶ on each card is the one player. Finish now keeps the last words. Gemini answers quicker (no thinking first, pieces sent side by side), Groq listens for Hindi with Whisper large v3, and Phone speech keeps only the text and says why when it can’t listen. The note is kept from the first moment. Settings › Voice notes is in sections, saved as you choose. Workspaces: tap Write, Draw, Board, Talk or All; Talk has its own colour, Voice is in Talk, Artboard in Board, and Paper (sticky notes, cards, sheets, cardboard) is its own tool in Board.',
      a: art('<rect x="0" y="0" width="240" height="140" fill="' + SOFT + '" opacity=".35"/><rect x="8" y="14" width="26" height="112" rx="13" fill="#26272b"/>' +
        ['#2b6cb0', '#d9822b', '#2f855a', '#b83280', '#7e57c2'].map(function (c, i) { return '<rect x="12" y="' + (26 + i * 19) + '" width="18" height="15" rx="5" fill="' + c + '" opacity="' + (i === 3 ? 1 : .55) + '"/>'; }).join('') +
        '<rect x="70" y="18" width="70" height="36" rx="3" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M78 30h52M78 40h36" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="150" y="18" width="70" height="30" rx="3" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M158 31h44" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="46" y="84" width="184" height="46" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="60" cy="98" r="4" fill="#e5484d"/><text x="70" y="102" font-size="11" font-weight="600" fill="' + INKC + '">1:24</text>' +
        '<rect x="56" y="108" width="44" height="15" rx="7.5" fill="' + A + '"/><rect x="104" y="108" width="44" height="15" rx="7.5" fill="' + RULE + '"/><rect x="176" y="108" width="44" height="15" rx="7.5" fill="' + SOFT + '"/>') },
    { t: 'Voice notes: talk while you walk', d: 'Tap + › Voice note on the notes screen (for a new note in the main folder; or Voice among the tools, also in the new Talk workspace) and talk in Hinglish: each pause writes what you said in Roman letters, on cards stacked in columns. A longer pause or “agla point” starts a new card, “naya column” a new column, “new recording” a new recording, “connect to …” joins this card to the earlier one those words match, and “recording band karo” ends it. Lowering the phone pauses; raise it and say “continue”. A red ring, a pill at the top, a buzz every few minutes and a pause after silence make sure a recording is never left on unnoticed. The recording goes to Drive (light, about 7 MB an hour) and ▶ on each card plays its part. Choose the engine (Gemini, Groq, Phone speech or Sarvam), add keys and see what each has used in Settings › Voice notes.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="40" y="38" width="22" height="40" rx="11" fill="none" stroke="' + A + '" stroke-width="3"/><path d="M32 66a19 19 0 0038 0M51 86v14" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/><rect x="92" y="30" width="56" height="30" rx="4" fill="' + SOFT + '" stroke="' + MUT + '"/><rect x="92" y="68" width="56" height="30" rx="4" fill="' + SOFT + '" stroke="' + MUT + '"/><rect x="158" y="30" width="48" height="30" rx="4" fill="' + SOFT + '" stroke="' + MUT + '"/><path d="M100 41h38M100 49h26M100 79h38M100 87h20M165 41h32M165 49h20" stroke="' + INKC + '" stroke-width="2.5" stroke-linecap="round"/><path d="M148 83c14 0 20-10 20-22" fill="none" stroke="' + A + '" stroke-width="2" marker-end="none"/><circle cx="51" cy="112" r="5" fill="' + Y + '"/>') },
    { t: 'Artboards', d: 'A new Artboard tool (in every tool layout, and in the Board and All tools workspaces): drag to draw an artboard, or drag inside one for an artboard in it. Whatever is on an artboard belongs to it: draw over it, or draw it over things, and they move with it. Drag its outline, or hold its name and drag (with any tool), to move it with everything on it; tap one to pick it, then drag a corner or side to resize, and use its bar to name it, export it as a picture cut to its edge, or delete it (with or without what is on it). Artboards show in the Map too, with a list to jump to each. In the Artboard card choose whether a thing belongs when its middle is inside or only when all of it is.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="44" y="40" width="96" height="70" fill="none" stroke="' + A + '" stroke-width="2"/><rect x="44" y="27" width="46" height="11" rx="3" fill="' + SOFT + '" stroke="' + A + '"/><rect x="152" y="52" width="48" height="58" fill="none" stroke="' + MUT + '" stroke-width="1.5"/><path d="M58 88c12-24 24-24 34-6s20 12 30-6" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><circle cx="112" cy="58" r="8" fill="' + Y + '"/><path d="M150 80h-12m6-6l6 6-6 6" fill="none" stroke="' + A + '" stroke-width="2"/>') },
    { t: 'Move your tool bars, and a History of every step', d: 'Every tool bar and card has a short line on its top (on its left for a bar lying across): drag it to put the bar anywhere. Drag the mark at the bottom to resize: a tool bar flows into two or more columns (or into a row), a card gets wider or taller. Each layout keeps its own places, upright and sideways; Settings › Tool layout › Reset positions puts them back. The clock beside Redo opens History: every step with a name (Pen line, Erase, Fill, Move, Layer added…); tap one to go straight to it. Draw after going back and the later steps stay as a side branch you can open and go back to. ☆ saves a step by name. History lasts while the note is open.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="28" width="26" height="84" rx="13" fill="' + INKC + '"/><path d="M41 34h12" stroke="' + SURF + '" stroke-width="2.5" stroke-linecap="round"/><path d="M66 70h26" stroke="' + A + '" stroke-width="3" stroke-linecap="round" stroke-dasharray="4 4"/><path d="M88 64l6 6-6 6" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/><rect x="100" y="56" width="48" height="30" rx="10" fill="' + INKC + '"/><rect x="156" y="28" width="52" height="84" rx="10" fill="' + SOFT + '" stroke="' + RULE + '"/><path d="M164 42h30M164 56h24M164 70h30" stroke="' + MUT + '" stroke-width="3" stroke-linecap="round"/><rect x="160" y="78" width="44" height="14" rx="5" fill="' + A + '"/><path d="M172 98l8 8 8-8" fill="none" stroke="' + MUT + '" stroke-width="2"/>') },
    { t: 'Flip, turn, Replace and more ways to pick', d: 'Select › Arrange now flips (left to right, upside down) and turns by 90°. Select › Replace: draw, write or fill the new version, press Replace, and it takes the old one\'s place, layer and group. Select › Tap and lasso: tap picks, hold adds or takes out, drag draws a loop (New / Adds / Takes out still work). Nudge / Smooth › Works on: everything under the circle, the first thing touched, or only the selection. Fill › Smoothing rounds off drawn shapes. Connect has the Paper choices too. In the Workspaces layout a tap goes round the workspaces without All tools (hold to choose All).',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M120 30v80" stroke="' + RULE + '" stroke-width="2" stroke-dasharray="4 4"/><path d="M110 40L60 100h50zM130 40l50 60h-50z" fill="' + A + '"/>') },
    { t: 'Pressure › Darkness', d: 'Pen › Pressure › Darkness: the colour itself gets darker the harder you press, and lighter with a light touch, while the line stays fully opaque (Pressure › Opacity, which lets the page show through, is still there and can be used with it). It works for pen strokes, from the next line on, and is kept in the note so other devices show it too (an app older than 3.46 shows such a line in its plain colour).',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M40 70h40" stroke="#9aa7b3" stroke-width="10" stroke-linecap="round"/><path d="M80 70h40" stroke="#5f7182" stroke-width="12" stroke-linecap="round"/><path d="M120 70h40" stroke="#2c3e50" stroke-width="14" stroke-linecap="round"/><path d="M160 70h40" stroke="#101820" stroke-width="16" stroke-linecap="round"/>') },
    { t: 'Smoother on busy notes', d: 'On notes with many lines: opening shows the page at once and fills in the rest of the lines in a moment, adding a layer and tapping in the Layers panel no longer redraw every line, moving the page with two fingers and erasing do less work on each move, and the folders list opens faster with thousands of notes. Nothing about your notes or how they are saved has changed.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M40 96c20-40 40-40 60-10s40 30 60-10 30-20 40-6" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M150 40h44M160 52h34M170 64h24" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Speed, taper and minimum size', d: 'Pen › Speed, taper and minimum size: Faster = thinner makes a quick stroke thinner than a slow one; Taper thins both ends of a line as the pen lifts; Minimum size is the thinnest that pressure or speed will make it. They are pen settings on this device (nothing new is saved in a note), all at 0 until you move them. How dark the colour gets with pressure is Pressure › Opacity.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M36 92C70 40 120 40 204 92C120 70 70 70 36 92Z" fill="' + INKC + '"/>') },
    { t: 'Colour palettes, a pressure curve, averaging and folders in folders', d: 'The Colours card has a palette to choose (Basic, Pastel, Earth, Vivid, Greys, or your own: New palette…, then + Add this colour), a Recent row of the colours you used last, and, in Chrome or Edge on a computer, an eyedropper that picks any colour on the screen. Pen › Pressure › Custom: drag the two handles of the curve to say how hard you press for how thick a line. Pen › Averaging follows the average of your last stretch of line, next to Smoothing and the Stabiliser. Opening a folder now also shows the folders inside it. And an older version of the app no longer throws away parts of a drawing it does not know from a newer one.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="52" cy="46" r="10" fill="' + A + '"/><circle cx="80" cy="46" r="10" fill="' + Y + '"/><circle cx="108" cy="46" r="10" fill="' + INKC + '"/><circle cx="136" cy="46" r="10" fill="' + MUT + '"/><rect x="40" y="70" width="70" height="40" rx="6" fill="none" stroke="' + RULE + '"/><path d="M40 110C62 110 68 78 110 70" fill="none" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/><path d="M140 100h60M140 84h60M140 68h60" stroke="' + RULE + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'Pen tablet, buttons and a stabiliser', d: 'Pen › Stabiliser holds the line back with a rope, so small shakes of the hand do not reach the page (the line catches up when you lift). Settings › Pen tablet: hold a key (Space by default, or Alt, Ctrl, Shift) and drag with the pen or mouse to move the page, and choose what each pen button and the pen\'s eraser end does: erase, move the page, or undo. A test box shows which button the app sees.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M40 52c10-6 14 6 24 0s14 6 24 0 14 6 24-1 14 6 24 0 14 4 22-1" fill="none" stroke="' + RULE + '" stroke-width="3" stroke-linecap="round"/><path d="M40 92h160" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Scroll mode', d: 'Linear mode is gone; Scroll mode takes its place. It is the free canvas, with zoom, turning and everything else, but one finger moves the page only straight up and down or straight across the screen, whichever way you start, even on a turned page. Two fingers still zoom, turn and move freely. The Scroll / Free button next to Map at the bottom right switches, for each note; an upright phone opens notes in Scroll mode (Settings › View › Scroll mode).',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><g transform="rotate(-12 120 70)"><rect x="62" y="34" width="116" height="72" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><path d="M78 56h70M78 70h84M78 84h56" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/></g><path d="M120 22v96M104 36l16-14 16 14M104 104l16 14 16-14" fill="none" stroke="' + A + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><rect x="150" y="104" width="60" height="16" rx="8" fill="' + SURF + '" stroke="' + A + '"/>') },
    { t: 'Smoother on busy pages', d: 'On a page with lots of drawing, moving, zooming and turning the page no longer draws every line again for each frame: the page moves as one picture and is drawn sharp again a moment after you stop. With many notes, the app no longer freezes for seconds while it opens, and saving a big drawing is quicker.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><g transform="rotate(-8 120 70)"><rect x="58" y="30" width="124" height="80" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><path d="M72 52c12-10 22 10 34 0s22 10 34 0 20 8 28 2M72 72c14-8 24 8 38 0s22 8 34 0M72 92c10-6 20 6 30 0" fill="none" stroke="' + INKC + '" stroke-width="3" stroke-linecap="round"/></g><path d="M36 118l18-18M54 100h-10M54 100v10" stroke="' + A + '" stroke-width="4" fill="none" stroke-linecap="round"/>') },
    { t: 'Tidier panels, one-tap undo', d: 'The tool rail and the little panels beside it (sub-tools, size slider) no longer overlap: when they would not all fit, the panels stand to the right of the rail. Tap with two fingers to undo and with three to redo (a quick tap with all fingers down together; not after a pinch or a move). Add image is now in the Image menu, and the Add space arrows are gone. Tool names show on hover with their description, and a small wobble of the pen no longer cancels them. Feedback reports now carry a short summary of this device\'s speed (numbers only, no notes).',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="26" width="26" height="88" rx="13" fill="' + INKC + '"/><rect x="72" y="62" width="40" height="52" rx="10" fill="' + SOFT + '" stroke="' + RULE + '"/><circle cx="160" cy="54" r="9" fill="' + A + '"/><circle cx="184" cy="54" r="9" fill="' + A + '"/><path d="M140 94h60" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'Zoom in Linear mode', d: 'Linear mode now zooms: pinch, or use − and + and Fit everything in the zoom menu, which did nothing there before. Zoomed in, you can move sideways within the column you are reading; zoomed out, you see more around it. It never turns. In Linear mode the navigator map zooms with two fingers (no − and + there), keeps one size, never zooms in past its frame, and thin lines show when it is zoomed out. Fit everything now takes in empty cards and keeps clear of the toolbars. Closing a T-spline curve on its first point no longer throws a stray line.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="70" y="22" width="100" height="96" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/><path d="M84 46h60M84 62h72M84 78h50M84 94h64" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><circle cx="182" cy="96" r="7" fill="' + A + '"/><circle cx="204" cy="74" r="7" fill="' + A + '"/><path d="M188 90l10-10" stroke="' + A + '" stroke-width="2" stroke-dasharray="3 3"/>') },
    { t: 'One navigator, a tidier rail', d: 'The navigator is now the same map in Linear mode and on the free canvas: switching modes changes only the mode. After a double tap takes you somewhere, the map comes back at the same zoom, and two fingers still zoom it. Arrows at its edges show there is more that way; tap one to move along. In Workspaces the tool rail stays between the tabs and the quick choices under it, and scrolls on a sideways phone instead of squashing. Also: Back closes a search first, the Add menu opens next to the picture button, the Colours button lights up while its colours are open, pictures show on the page as soon as they arrive, and drawing tools no longer let you type into a text box. A locked group shows one lock, a curved fill drawn zoomed in stays smooth, and a fill shape you draw now goes on top instead of under pictures.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="110" y="34" width="96" height="78" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="134" y="54" width="40" height="30" rx="4" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="4 3"/><circle cx="158" cy="40" r="5" fill="' + A + '"/><circle cx="158" cy="106" r="5" fill="' + A + '"/><rect x="30" y="30" width="20" height="84" rx="10" fill="' + INKC + '" opacity=".85"/>') },
    { t: 'Curves', d: 'A new Curve tool, next to the Pen (in Draw and All tools too): Line, Catmull-Rom, Bézier, B-spline, NURBS and T-spline. Tap to place points (tap the last one again to finish, the first one to close a loop), or choose Trace and draw over your sketch: a curve is fitted to it. Drag a point to move it, tap the curve to add one; NURBS and T-spline points have a pull. Any curve can become any other kind, keeping its shape. Pick ends to Join two curves, Break one at a point, Close a loop. Curves never squiggle: Nudge moves their nearest point (a straight line just turns about its other end), and Erase › Slice leaves curves. Select a pen line and tap To curve, or a curve and To pen line, to switch between the two. Straight lines made by holding the pen are curves too.',
      a: art('<path d="M30 110C60 20 150 130 210 30" fill="none" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><path d="M30 110L78 34M210 30l-52 80" stroke="' + A + '" stroke-width="2" stroke-dasharray="4 4"/><circle cx="30" cy="110" r="7" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/><circle cx="210" cy="30" r="7" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/><rect x="72" y="28" width="12" height="12" fill="' + A + '"/><rect x="152" y="104" width="12" height="12" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/>') },
    { t: 'Workspaces', d: 'Settings › Tool layout › Workspaces. On the left edge: the workspace button (Write, Draw, Board, All) with its tools above and below it, always there. Tap the button for the next workspace, or hold it and slide your finger or pen onto one. Hand, Select and Colours are in every workspace; Layers sits alone on the right edge. Tap a tool again for its sub-tools in a small panel: scroll it up and down to reach all of them. The page is the same in every workspace. The other layouts are back as they were (no workspace button in them).',
      a: art('<rect x="14" y="14" width="212" height="112" rx="12" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="22" y="26" width="26" height="88" rx="13" fill="' + INKC + '" opacity=".85"/><rect x="25" y="60" width="20" height="20" rx="6" fill="' + A + '"/><rect x="56" y="40" width="70" height="62" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><path d="M64 54h50M64 66h40M64 78h46M64 90h30" stroke="' + RULE + '" stroke-width="4" stroke-linecap="round"/><rect x="200" y="58" width="18" height="24" rx="9" fill="' + INKC + '" opacity=".85"/>') },
    { t: 'Crop on the picture, rounder circles', d: 'Crop works like Excalidraw now: the part cut off shows faded around the picture; drag the corners or sides of the frame to crop, and drag inside to slide the picture under it. The bar under a selection keeps clear of the tool rail and wraps into two rows instead of running under it. Draw a circle and hold: it becomes a circle, not a six-sided shape, even when the line wobbles or overlaps where it began. Lines drawn lightly with a pen no longer end in a dot. Undo keeps its history when a change arrives from Drive. The Linear navigator opens showing the whole page, and two fingers zoom it anywhere, the frame too. A pinch on a card in Open tabs zooms that card, not the whole app. A note on a textured page shows its texture in the notes list. Pen first layout: one button opens all the tools in two rings, the everyday ones inside and every other tool outside (Nudge/Smooth, Text art and Connect are back); the middle opens the settings of the tool in use. No more holding a finger on the page, and the bar shows no copies of the ring\'s tools, only Colours and Layers beside it. Settings › Tool layout › Rings has three kinds to try: A full rings, B arcs from the button, C every tool inside with the tool\'s options outside. New: workspaces. The first button on the rail (or in Pen first) picks Write, Draw, Links, Board or All tools; Hand, Select and Layers are in every workspace, and the page stays the same in all of them.',
      a: art('<rect x="40" y="20" width="160" height="100" rx="6" fill="' + SOFT + '" opacity=".6"/><rect x="80" y="40" width="90" height="62" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><path d="M80 54V40h14M156 40h14v14M170 88v14h-14M94 102H80V88" fill="none" stroke="' + A + '" stroke-width="5" stroke-linecap="round"/><circle cx="125" cy="71" r="18" fill="none" stroke="' + INKC + '" stroke-width="3"/>') },
    { t: 'Navigator, faster sync, pictures', d: 'One button at the bottom right opens the navigator, always. Linear and Free are chosen inside it: in Linear mode it is a map of the whole page (one finger moves around it, two fingers zoom, drag the frame, double tap to go); on the free canvas it is the small map. Notes and changes from your other devices now show within about 20 seconds (and at once when you open a note or come back to the app). Pictures go on the page at once and are copied to Drive in the background; pick one (with Select, or one tap with Text) to move, resize, turn, or Crop it. Also: Add is back among all the tools in Pen first, its last button opens Layers (hold it for all the tools), tabs sit in the top row on wide screens, a second tap on Create no longer makes two folders, and the feedback bar never squashes its colours.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="120" y="40" width="88" height="62" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="126" y="46" width="34" height="14" rx="4" fill="' + A + '" opacity=".35"/><rect x="162" y="46" width="34" height="14" rx="4" fill="none" stroke="' + RULE + '"/><rect x="140" y="68" width="40" height="26" rx="4" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="5 4"/><rect x="150" y="106" width="58" height="14" rx="7" fill="' + SURF + '" stroke="' + A + '"/><path d="M34 40h60M34 54h44M34 68h52" stroke="' + RULE + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Smoother on busy pages', d: 'Fills, undo, delete and erase now change only what changed instead of redrawing the whole page (about a second each on a busy page on a slower tablet). Sliders work once per frame. Saving waits until you pause and never runs mid-line. On tablets that draw with their graphics chip, a busy page moves as one picture while you pan or zoom (Settings › Smoothness). Fixed: patterned fills could vanish after leaving a note and opening it again. New: Settings › Smoothness › Show the smoothness meter; its figures go with your feedback.',
      a: art('<rect x="70" y="50" width="120" height="34" rx="17" fill="#222" opacity=".8"/><circle cx="90" cy="67" r="6" fill="#4caf50"/><rect x="104" y="62" width="70" height="10" rx="5" fill="#fff" opacity=".85"/><rect x="60" y="110" width="140" height="6" rx="3" fill="' + RULE + '"/><circle cx="150" cy="113" r="10" fill="' + A + '"/>') },
    { t: 'Smoother fills, tabs at a glance', d: 'Patterned fills are drawn as one picture now, so drawing, erasing and picking on pages with patterns is much lighter. Drawing a fill shape: a pause half way no longer turns it into a clean shape; only holding where you started does. Pick a filled shape: its patterns show as pictures, Turn rotates the pattern, + New makes one. Pen › your own tip: Spacing, and Spacing follows pressure. Open tabs spreads your tabs out as pages to pick from. The side map has arrows to see more around it and zooms with two fingers or − and +. Tab names stay readable over drawings.',
      a: art('<rect x="30" y="34" width="60" height="80" rx="8" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="100" y="26" width="60" height="88" rx="8" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="170" y="34" width="60" height="80" rx="8" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M112 60 q18 -18 36 0 t0 30 q-18 18 -36 0z" fill="' + A + '" opacity=".35"/>') },
    { t: 'Two devices, nothing lost', d: 'A note changed on two devices (even both offline) is now combined by itself, with no question. Changes in different places are all kept. If the same paragraph was rewritten on both, both versions stay, each under a small label like "from phone, 24 Nov 06:40": delete the one you don\'t want. A note deleted on one device but changed on another comes back with the change.',
      a: art('<rect x="20" y="30" width="70" height="90" rx="10" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="170" y="22" width="60" height="100" rx="10" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="32" y="48" width="44" height="6" rx="3" fill="' + A + '"/><rect x="182" y="64" width="36" height="6" rx="3" fill="' + INKC + '" opacity=".6"/><path d="M92 74 C110 74 112 100 124 100 M168 74 C150 74 148 100 136 100" stroke="' + A + '" stroke-width="2.4" fill="none"/><circle cx="130" cy="104" r="12" fill="' + A + '"/><path d="M124 104 l4 4 8 -8" stroke="#fff" stroke-width="2.4" fill="none"/>') },
    { t: 'Paper and connectors', d: 'Text card › Paper adds sticky notes (six colours), index cards, sheets and cardboard to the page, or turns the text box in use into one. Write on them, move them, stretch them from the corner. The new Connect tool joins things: drag from one to another, or out to empty space for a new note already joined. Tap a line to change its arrows or delete it.',
      a: art('<rect x="24" y="26" width="70" height="62" rx="3" fill="#ffe680"/><rect x="150" y="60" width="76" height="52" rx="3" fill="#fffefa" stroke="' + RULE + '"/><rect x="150" y="60" width="76" height="3" fill="#dc5046" opacity=".5"/><path d="M94 57 C122 57 122 86 148 86" stroke="' + INKC + '" stroke-width="2.4" fill="none"/><path d="M141 81 l8 5 -8 5" fill="none" stroke="' + INKC + '" stroke-width="2.4"/><rect x="36" y="40" width="40" height="6" rx="3" fill="rgba(0,0,0,.2)"/><rect x="36" y="54" width="30" height="6" rx="3" fill="rgba(0,0,0,.2)"/>') },
    { t: 'Small touches', d: 'Drag a tab (hold it first on a phone) to change its place. Text card › Spacing now has Letters (tight to wider) for a text box. Settings › Fonts › Default text sets the font and size of all text. On a computer the pen-size slider stays faint until you point at it.',
      a: art('<rect x="20" y="40" width="64" height="30" rx="9" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="92" y="34" width="64" height="30" rx="9" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="164" y="40" width="56" height="30" rx="9" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M110 98 h60 M170 98 l-8 -6 M170 98 l-8 6" stroke="' + A + '" stroke-width="3" fill="none" stroke-linecap="round"/><text x="28" y="124" font-size="16" fill="' + INKC + '" letter-spacing="3">A B C</text>') },
    { t: 'More room, easier moves', d: 'The page now runs under the top buttons and tabs, and a button fades away while you draw or move something under it. With Text, one tap picks a text box: drag it to move it, tap outside to let go, double tap to type. In the side map, drag the frame (or tap a part) to choose what the screen will show, then double tap to go there.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="196" cy="30" r="9" fill="' + SOFT + '" opacity=".35"/><rect x="40" y="46" width="110" height="40" rx="6" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="6 4"/><rect x="48" y="56" width="80" height="7" rx="3" fill="' + RULE + '"/><rect x="48" y="70" width="60" height="7" rx="3" fill="' + RULE + '"/><path d="M150 96 q20 -30 46 -60" stroke="' + A + '" stroke-width="3" fill="none" stroke-linecap="round"/>') },
    { t: 'Fixes from your feedback', d: 'The tab now shows a note\u2019s name as you type it (and no stray tags when it has no title). Text stays where you left it when you tap outside. In Tap-to-pick, one finger pans. Double tapping a spot on the side map just moves there; it no longer starts typing.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="26" width="64" height="18" rx="6" fill="' + SOFT + '"/><rect x="104" y="26" width="64" height="18" rx="6" fill="' + SURF + '" stroke="' + A + '"/><rect x="40" y="62" width="120" height="8" rx="4" fill="' + RULE + '"/><rect x="40" y="80" width="90" height="8" rx="4" fill="' + RULE + '"/><circle cx="178" cy="96" r="10" fill="' + A + '" opacity=".25"/>') },
    { t: 'Four ways to lay out the tools', d: 'Settings › Look › Tool layout. Rail: the column you know. Wheel (like Concepts): tools, colours, size and opacity on one wheel; tap the middle for settings, drag the ring to move it, it shrinks to a dot while you draw. Pucks (like Sketchbook): a tool bar, a size puck (drag up/down for size, sideways for opacity), a colour puck and a corner menu. Pen first: just your last tools; hold one finger still on the page (or right-click) and all the tools come to it. Each fits itself to phone, tablet and computer, upright or sideways; on an upright phone the settings card is tall and narrow so the page stays in view.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="70" cy="70" r="36" fill="#26272b"/><circle cx="70" cy="70" r="14" fill="' + SURF + '"/><rect x="122" y="28" width="84" height="16" rx="8" fill="#26272b"/><circle cx="134" cy="92" r="14" fill="#26272b"/><circle cx="182" cy="92" r="14" fill="' + A + '"/>') },
    { t: 'Looks, grey, motion, and every note in a tab', d: 'Settings › Look: four looks (Paper, Sketchbook, Studio, Playful), each in Light or Grey (grey replaces the old near-black dark), and Motion: Off, Gentle or Lively. Every note you open now gets its own tab. And when a note was changed on two devices, the newer change is kept by itself; the other version stays in ••• › Version history.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="30" width="38" height="80" rx="10" fill="#f2ebdd" stroke="#d6c8ae"/><rect x="80" y="30" width="38" height="80" rx="10" fill="#eeeeec" stroke="#26272b" stroke-width="3"/><rect x="126" y="30" width="38" height="80" rx="14" fill="#fff6e8" stroke="#e4572e" stroke-width="2"/><rect x="172" y="30" width="38" height="80" rx="10" fill="#3d3e42"/>') },
    { t: 'Tabs: several notes open at once', d: 'Tap a link to another note and it opens in a new tab; the note you came from stays open. Tabs show as a strip at the top: tap one to switch, × to close it, + (or ••• › Open another note in a new tab) to pick another note. A note opened from the list goes in the tab you were in. The tabs, and the note you were in, come back when the app opens again; from the list, “Open tabs” takes you back.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="30" y="24" width="56" height="20" rx="6" fill="' + SOFT + '"/><rect x="92" y="24" width="56" height="20" rx="6" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="154" y="24" width="40" height="20" rx="6" fill="' + SOFT + '"/><path d="M40 62h150M40 78h120M40 94h136" stroke="' + RULE + '" stroke-width="6" stroke-linecap="round"/>') },
    { t: 'Perspective, isometric and text tools', d: 'Guides now has perspective (1, 2 or 3 vanishing points), an isometric grid and a square grid. With one on, a Pen line heads for the nearest vanishing point (or goes level or upright), or takes the nearest grid direction; a curve stays free. Drag the round points to move them. And the Text tool has its own card (tap T twice): letters (bold, font, size, colour), paragraphs (body, headings, quote, code, lists, indent, alignment incl. justify) and spacing between lines and paragraphs for the box.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M28 56H212" stroke="' + A + '" stroke-width="1.5"/><circle cx="60" cy="56" r="5" fill="none" stroke="' + A + '" stroke-width="2"/><circle cx="180" cy="56" r="5" fill="none" stroke="' + A + '" stroke-width="2"/><path d="M120 40V110M120 40L60 56M120 110L60 56M120 40L180 56M120 110L180 56M96 47V100M146 47V100" stroke="' + INKC + '" stroke-width="2" fill="none"/>') },
    { t: 'Your own fonts, also offline', d: 'Put font files (.ttf, .otf, .woff) in the Fonts folder inside your main folder in Drive, or add them from Settings › Fonts. Each is kept on this phone too, so it works without the internet, and it shows in every font list. The six built-in fonts always work offline. Also new: the side map takes in the screen you are on, so a drawing that runs half here and half to the side can be picked whole; in the Text tool a double tap starts typing; and the app no longer slows down after many notes are opened.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><text x="40" y="66" font-family="Lora, serif" font-size="34" fill="' + INKC + '">Aa</text><text x="104" y="66" font-family="Caveat, cursive" font-size="36" fill="' + A + '">Aa</text><text x="160" y="66" font-family="Permanent Marker, cursive" font-size="28" fill="' + INKC + '">Aa</text><path d="M40 96h160" stroke="' + RULE + '" stroke-width="2"/><text x="120" y="116" text-anchor="middle" font-size="12" fill="' + INKC + '">Drive › Fonts</text>') },
    { t: 'The Hand and Text are two tools', d: 'The Hand only moves the page: one finger drags it, and a tap does nothing. Double tap a drawing, picture or text to pick it (Select opens with it picked). Triple tap to type: in the text you tap, or new text on empty space; the rail switches to Text. Text (the T under the Hand) is for typing: double tap text to type in it (one tap only moves around, so the keyboard stays down). With every tool, two fingers move, zoom and turn the page. Typing also carries on after you come back from another app.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="28" width="40" height="84" rx="10" fill="' + SOFT + '" stroke="' + RULE + '"/><circle cx="54" cy="48" r="12" fill="' + A + '"/><text x="54" y="96" text-anchor="middle" font-size="26" font-weight="700" fill="' + INKC + '">T</text><path d="M96 52h104M96 68h80M96 84h92" stroke="' + RULE + '" stroke-width="3"/><circle cx="150" cy="70" r="5" fill="' + A + '"/><circle cx="150" cy="70" r="12" fill="none" stroke="' + A + '" stroke-width="2"/><circle cx="150" cy="70" r="19" fill="none" stroke="' + A + '" stroke-width="1.5" opacity=".6"/>') },
    { t: 'Linear mode: see a whole side', d: 'Tap an arrow at the edge and a map opens of everything that way: the whole right side, left side, above, below or a corner, not only the nearest part. Scroll it, and double tap a part to bring it into the column. The dashed outline shows where you are. A double tap on the arrow still goes straight to the nearest part. A note now opens in Linear mode or as a free canvas, the way you left it.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="24" width="70" height="92" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="122" y="24" width="86" height="92" rx="8" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><rect x="128" y="40" width="40" height="30" rx="6" fill="none" stroke="' + A + '" stroke-dasharray="5 4"/><path d="M132 86h60M132 98h44" stroke="' + RULE + '" stroke-width="3"/><path d="M108 70l8-6v12z" fill="' + A + '"/>') },
    { t: 'Your Obsidian vault, copied in', d: 'Settings › Copy notes in › From Obsidian copies a whole vault from your computer into Second brain, keeping its folders. [[Links]] become note links: tap one to open that note (while writing, tap it twice). ••• › Linked from… lists the notes that link to the one you are in. Excalidraw drawings and canvases come in as sharp pictures, with their words below for search. The vault itself is only read, never changed.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="30" width="64" height="80" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="142" y="30" width="64" height="80" rx="8" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><path d="M98 70h40" stroke="' + A + '" stroke-width="3"/><path d="M130 62l8 8-8 8" fill="none" stroke="' + A + '" stroke-width="3"/><path d="M44 46h44M44 58h34M44 70h40" stroke="' + RULE + '" stroke-width="3"/>') },
    { t: 'Choose how a link shows', d: 'When you add a web link you now choose how it shows: a link card that opens the page in your browser, the page itself in a window, or a picture of the page (made by a free screenshot service, so the address is sent to it). Select the link later and tap its mode button to change it any time.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="40" y="30" width="72" height="26" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="128" y="30" width="72" height="50" rx="6" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><rect x="40" y="72" width="72" height="40" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/>') },
    { t: 'Linear mode shows what is off to the side', d: 'On an upright phone, notes scroll up and down as a column, and now arrows at the edges and corners show where more is: drawings, text or pictures off to the side, above or below. Tap an arrow to peek at it for a moment; double tap it (or tap the peek) to move the column there. The note remembers where you were when you open it again. Shake the phone to switch to the free canvas and back; on a tablet use the Linear/Free button. View › Lock zoom and turn keeps a note zoomed and turned as you set it, and fingers then only scroll along the lines or down the columns.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="70" y="26" width="100" height="88" rx="8" fill="' + SOFT + '" stroke="' + RULE + '"/><circle cx="200" cy="70" r="11" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/><path d="M197 65l5 5-5 5" fill="none" stroke="' + A + '" stroke-width="2"/><circle cx="40" cy="34" r="11" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/>') },
    { t: 'Your tools, your order', d: 'In Settings there is now a Tools list: move each tool up or down to put the side rail in the order you like. Original order puts it back.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="150" y="26" width="52" height="20" rx="6" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><rect x="150" y="54" width="52" height="20" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="150" y="82" width="52" height="20" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/>') },
    { t: 'Links between notes, locks, and adding made simple', d: 'The Add button opens your files straight away: pick several of any kind. Hold it to add the link you copied. Select a part of a note and tap the link symbol, then hold Add in another note: that part shows there, live, with Open to jump to it (••• › Copy a link to this note does the whole note). Select › Lock: can\'t be erased, or can\'t be selected; tap the little sign to unlock. The lasso corner now has New, + Add and − Remove. Feedback notes can be dragged by their corner, and show in the picture exactly as typed.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="34" y="30" width="70" height="80" rx="8" fill="' + SOFT + '" stroke="' + A + '"/><rect x="136" y="30" width="70" height="80" rx="8" fill="' + SOFT + '" stroke="' + A + '"/><path d="M104 70h32" stroke="' + A + '" stroke-width="3" stroke-dasharray="5 4"/><circle cx="196" cy="34" r="10" fill="' + A + '"/>') },
    { t: 'Videos, sounds, PDFs and links on the page', d: 'The picture button in the tools (and Add image in the ••• menu) now adds any file: a picture, a video, a sound or a PDF. A PDF\'s pages go on the page one under another, ready to write on. Every file is saved once in Attachments in your Drive, named by what is in it, so adding the same file again (in this note or another) reuses it. Links go on as a card or as a window showing the page; switch between them from Select. With the Hand, videos play and links open.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="36" y="30" width="80" height="54" rx="6" fill="' + INKC + '"/><path d="M68 46l18 11-18 11z" fill="' + SURF + '"/><rect x="128" y="30" width="76" height="30" rx="6" fill="' + SOFT + '" stroke="' + A + '"/><rect x="128" y="68" width="40" height="46" rx="3" fill="#fff" stroke="' + RULE + '"/><rect x="172" y="68" width="40" height="46" rx="3" fill="#fff" stroke="' + RULE + '"/>') },
    { t: 'Page backgrounds, clean curves, names on hover', d: 'In a note, the ••• menu now has Page: plain, grid, dots or lines, on the theme or a paper colour (white, cream, kraft, grey, slate, black). Holding the pen at the end of an arc now makes a clean arc, and a wave a smooth curve, instead of straight pieces. Hover the pen over any tool or option to see its name. In the notes list, pinch a page picture with two fingers to zoom in and move around; double-tap to put it back.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M40 30v80M72 30v80M104 30v80M136 30v80M168 30v80M200 30v80M30 46h180M30 78h180M30 110h180" stroke="' + RULE + '"/><path d="M60 96a40 40 0 0 1 80 0" fill="none" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Faster drawing, and your feedback fixed', d: 'Pencil and your own pen tips no longer lag, and big pencil scribbles no longer vanish. Plain really is plain again. Text and drawings now stack by what is in front: new drawings go over older text, and Select › Arrange moves text boxes to the front or back too. Undo and redo are a two- or three-finger double tap. Zoom out down to 1%, and draw across the top of the page. Tap the dot on the size slider for colours; double-tap the slider for sizes up to 120. Each pen remembers its own size and colour. Select now shows symbols (hover or hold for names), with Align apart from Arrange, side handles to stretch, and line width under Colour. Fill: hold for a clean shape; patterns show while you draw and can be bigger or spaced out. Any text size in the Aa menu. Notes with drawings show a picture of the page in the list.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M40 92c20-40 40-40 60 0s40 40 60 0" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/>' +
        '<rect x="150" y="30" width="22" height="22" rx="5" fill="none" stroke="' + A + '" stroke-width="2"/><rect x="178" y="30" width="22" height="22" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><circle cx="56" cy="40" r="9" fill="' + Y + '"/>') },
    { t: 'A brighter look', d: 'Warm paper, a coral accent and a sunny new-note button, in the colours of Motley, the studio behind Serendipity. The icon is now just the petals, with a pen nib at the centre.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><g transform="rotate(0 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#e8553d"/></g><g transform="rotate(45 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#f2b134"/></g><g transform="rotate(90 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#2a9d8f"/></g><g transform="rotate(135 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#3d5a98"/></g><g transform="rotate(180 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#ef8fa0"/></g><g transform="rotate(225 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#f2b134"/></g><g transform="rotate(270 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#2a9d8f"/></g><g transform="rotate(315 120 70)"><path d="M120 70 C 113 50, 113 35, 120 22 C 127 35, 127 50, 120 70 Z" fill="#3d5a98"/></g><circle cx="120" cy="70" r="15" fill="#1b1b1f"/><path d="M120 84 L112 70 C 112 64, 115 59, 120 57 C 125 59, 128 64, 128 70 Z" fill="#f4efe6"/><circle cx="120" cy="68" r="2" fill="#1b1b1f"/>') },
    { t: 'Hold a note, like in Keep', d: 'In the notes list, hold a note: it is picked, and a bar offers Pin, Labels, Move to folder, Make a copy, Combine and Delete. Tap other notes to pick them too. Hold a note and, without lifting, drag it to put it somewhere else in the list; it stays there on every device.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="36" y="28" width="70" height="40" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="36" y="76" width="70" height="36" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="114" y="28" width="70" height="40" rx="6" fill="none" stroke="' + RULE + '" stroke-dasharray="4 3"/>' +
        '<g transform="rotate(-4 160 90)"><rect x="124" y="66" width="74" height="44" rx="6" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/></g><circle cx="190" cy="68" r="7" fill="' + A + '"/>') },
    { t: 'Now called Serendipity', d: 'The delight of finding connections you were not looking for, as quick notes spread out, link up and become ideas. New icon too. Your notes stay exactly where they are; you can rename the Drive folder in Settings › Folders.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M80 82l30-28 32 15-17 36z M110 54l15 51" fill="none" stroke="' + A + '" stroke-width="3" stroke-linejoin="round"/>' +
        '<circle cx="80" cy="82" r="7" fill="' + A + '"/><circle cx="110" cy="54" r="7" fill="' + A + '"/><circle cx="125" cy="105" r="7" fill="' + A + '"/><circle cx="142" cy="69" r="10" fill="' + Y + '"/>' +
        '<circle cx="50" cy="40" r="3" fill="' + INKC + '" opacity=".4"/><circle cx="185" cy="38" r="3" fill="' + INKC + '" opacity=".4"/><circle cx="190" cy="104" r="3" fill="' + INKC + '" opacity=".4"/>') },
    { t: 'Shapes by holding, Distort, and styles everywhere', d: 'Draw a rough circle, box, triangle, star or line and keep the pen still at the end: it becomes a clean shape; keep holding and move to size or turn it. Select something and tap Distort: drag corners for perspective, the dots on the sides to skew. Lines now look right while you draw them (pencil, your own tips and lines). A tip can grow, or show more of itself, as you press harder. Your tips, lines and patterns are kept in Drive, so every device has them; rename or move the main folder in Settings.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="62" cy="70" r="26" fill="none" stroke="' + INKC + '" stroke-width="3"/><path d="M110 46l40 6-6 52-44-10z" fill="none" stroke="' + A + '" stroke-width="3"/>' +
        '<path d="M190 44l7 15 16 2-12 11 3 16-14-8-14 8 3-16-12-11 16-2z" fill="none" stroke="' + Y + '" stroke-width="2.5" stroke-linejoin="round"/>') },
    { t: 'Make your own pen tips, lines and patterns', d: 'Tap Pen again, then + Tip or + Line: draw a tip shape in the circle, or one stretch of a line between the marks, and every line you draw uses it. Tap Fill again, then + Pattern: draw one tile with any pen and colour, and fills use it, repeating seamlessly. Pick Edit to change one (Save changes it everywhere, Save as new keeps both). Notes carry a copy of the styles they use.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><defs><pattern id="wnp" patternUnits="userSpaceOnUse" width="12" height="12"><circle cx="4" cy="4" r="2" fill="' + A + '"/><circle cx="10" cy="9" r="1.3" fill="#c0392b"/></pattern></defs>' +
        '<circle cx="160" cy="70" r="36" fill="url(#wnp)"/><path d="M40 90l8-12 8 12 8-12 8 12 8-12 8 12" fill="none" stroke="' + INKC + '" stroke-width="2.5" stroke-linejoin="round"/><g fill="' + Y + '"><circle cx="44" cy="52" r="5"/><circle cx="60" cy="48" r="5"/><circle cx="76" cy="46" r="5"/><circle cx="92" cy="48" r="5"/><circle cx="108" cy="52" r="5"/></g>') },
    { t: 'Quick choices, and text you can draw on', d: 'Each tool now keeps its most-used choice in the bottom-left corner: pen size, Text art size and font (tap Aa), Whole or Slice for the eraser, Lasso or Tap for Select, Nudge or Smooth, Shape or Tap area for Fill. Tap a tool again for everything else. Select Text art and tap To outlines: each letter becomes pen lines you can erase, nudge, fill or redraw. Move is gone: Select and the Hand do it.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="30" y="56" width="28" height="60" rx="14" fill="' + SOFT + '" stroke="' + RULE + '"/><circle cx="44" cy="70" r="6" fill="' + INKC + '"/>' +
        '<text x="80" y="90" font-family="Lora, serif" font-size="44" fill="none" stroke="' + A + '" stroke-width="1.6">Abc</text>') },
    { t: 'Shapes, and notes that join and split', d: 'Select two or more things and tap Combine shapes: Join, Cut out, Overlap or Exclude. The parts stay whole: switch between them any time, or Release to get the parts back. In the notes list, hold a note to pick it, tap others, then Duplicate or Combine them into one note (side by side; Undo is there). In a note, select something and tap To new note to copy it, or extract it, into a note of its own.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><circle cx="80" cy="70" r="34" fill="' + A + '"/><circle cx="114" cy="70" r="34" fill="' + SURF + '"/>' +
        '<rect x="150" y="34" width="46" height="34" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><rect x="160" y="74" width="46" height="34" rx="5" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/>') },
    { t: 'Serendipity, and images on the page', d: 'Quick Notes is now Serendipity: an endless page where ideas branch off. Your notes and Drive folder stay as they are. Images can now sit anywhere on the page: use the new Image button in the tools, move, resize and turn them with Select, and put them in front of or behind drawings. Select a text box holding images (Keep notes, for example) and tap Take images out to free them.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><g transform="rotate(-6 120 70)"><rect x="96" y="34" width="96" height="64" rx="6" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><path d="M102 92l24-24 18 18 12-12 30 18" fill="none" stroke="' + A + '" stroke-width="3"/></g>' +
        '<path d="M50 112c6-30 14-50 22-70" stroke="' + INKC + '" stroke-width="6" stroke-linecap="round" fill="none"/><path d="M62 74c12-8 22-8 32-18" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round" fill="none"/><circle cx="94" cy="56" r="7" fill="' + Y + '"/>') },
    { t: 'Select, line up, and collectives', d: 'The Lasso is now Select. In its card you can choose Lasso or Tap to pick (tap things to add them, tap again to take them out), and whether it picks from all layers, this layer or this group. Arrange lines things up, spreads them evenly, and brings them forward or sends them back. Collective ties things from different layers together, text included, so they move, turn and fade as one. To Text art and To text box switch text between the two kinds.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="50" y="30" width="140" height="70" rx="6" fill="none" stroke="' + A + '" stroke-width="2" stroke-dasharray="6 4"/>' +
        '<path d="M60 40v50" stroke="' + A + '" stroke-width="3"/><rect x="62" y="42" width="60" height="12" rx="3" fill="' + INKC + '" opacity=".7"/><rect x="62" y="60" width="96" height="12" rx="3" fill="#c0392b" opacity=".7"/><rect x="62" y="78" width="40" height="12" rx="3" fill="' + Y + '" opacity=".8"/>') },
    { t: 'Text art, and text that stays straight', d: 'The new Text art tool (A in the tools) writes text that is part of your drawing: in a layer, in front of or behind drawings, with fonts, size, colour and opacity, and you can lasso it to move, turn or recolour. On a turned page, new text starts straight to you, then turns with the page. Lasso it and tap Straighten to line it up with the page again. The Lasso now picks what is partly, mostly or fully inside its loop.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M36 92c30-30 60 10 90-6s50-20 80 0" fill="none" stroke="' + A + '" stroke-width="10" stroke-linecap="round" stroke-opacity=".45"/>' +
        '<text x="48" y="84" font-family="Permanent Marker, cursive" font-size="34" fill="#c0392b" transform="rotate(-6 120 70)">Art!</text><text x="140" y="56" font-family="Lora, serif" font-size="20" fill="' + INKC + '">Aa</text>') },
    { t: 'Fonts, pressure and a smarter lasso', d: 'Text now comes in six fonts (the F button while typing). The Lasso picks up text along with drawings. Under Pen: how pressure and tilt change thickness and opacity, a pressure curve, and Check my pen to see what your pen reports.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><text x="40" y="58" font-family="Caveat, cursive" font-size="30" fill="' + INKC + '">Aa</text><text x="96" y="58" font-family="Lora, serif" font-size="26" fill="' + INKC + '">Aa</text><text x="150" y="58" font-family="Permanent Marker, cursive" font-size="24" fill="' + INKC + '">Aa</text>' +
        '<path d="M40 96c30-14 60 14 90 0s40-10 60 0" fill="none" stroke="' + A + '" stroke-width="6" stroke-linecap="round" stroke-opacity=".55"/>') },
    { t: 'Tools at the side', d: 'The drawing tools are now a slim floating column at the side of the page. Tap a tool to use it; tap it again for its settings, in a small card beside it. ⇄ in the card moves the tools to the other side.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="184" y="24" width="24" height="92" rx="12" fill="' + SOFT + '" stroke="' + RULE + '"/>' +
        '<circle cx="196" cy="40" r="7" fill="' + A + '"/><circle cx="196" cy="60" r="4" fill="' + MUT + '"/><circle cx="196" cy="78" r="4" fill="' + MUT + '"/><circle cx="196" cy="96" r="4" fill="' + MUT + '"/>' +
        '<rect x="104" y="28" width="72" height="50" rx="10" fill="' + SURF + '" stroke="' + A + '"/><path d="M114 44h40M114 56h52M114 68h30" stroke="' + MUT + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Drawing keeps up with your pen', d: 'Strokes now appear as fast as you write, and erasing no longer stalls on big drawings. A new Smoothing slider under Pen steadies shaky lines.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M44 92c18-40 34-46 50-20s30 22 46-6 32-30 56 0" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M190 60l12-12 6 6-12 12z" fill="' + A + '"/><path d="M48 108h60" stroke="' + A + '" stroke-width="4" stroke-linecap="round"/><circle cx="84" cy="108" r="7" fill="' + SURF + '" stroke="' + A + '" stroke-width="3"/>') },
    { t: 'Layers, like Affinity', d: 'Tap a layer to draw on it; tap it again for its settings. Hold a layer to pick several, then group, hide, merge or delete them. Hold and drag to move a layer, into a group or out of one. Text belongs to a layer too: it hides, locks and fades with it.',
      a: art('<rect x="60" y="14" width="120" height="112" rx="16" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="72" y="28" width="96" height="30" rx="8" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><rect x="72" y="66" width="96" height="30" rx="8" fill="' + SURF + '" stroke="' + RULE + '"/>' +
        '<rect x="78" y="33" width="30" height="20" rx="4" fill="' + SURF + '"/><path d="M82 48c6-8 10 2 16-6" stroke="' + INKC + '" stroke-width="2" fill="none"/><rect x="78" y="71" width="30" height="20" rx="4" fill="' + SOFT + '"/>') },
    { t: 'Double-tap to write, pen size at hand', d: 'Double-tap anywhere on the page with a finger to start typing there; the pen just writes. The pen size slider now sits on the page while you write. Under Pen › Finger, choose whether your finger draws or moves the page.',
      a: art('<rect x="40" y="18" width="160" height="104" rx="16" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M70 90c14-26 30-26 44-6" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><circle cx="150" cy="70" r="16" fill="' + A + '" opacity=".3"/><circle cx="150" cy="70" r="7" fill="' + A + '"/>') },
    { t: 'Send feedback', d: 'The round button now sits in the top bar. Touch it and it takes a picture of the app that instant, menus and all. Draw on it with pen or finger, add notes with Text, and tap the button again to send. Two fingers tap to undo, three to redo.',
      a: art('<rect x="60" y="12" width="120" height="116" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="74" y="28" width="92" height="10" rx="5" fill="' + MUT + '" opacity=".35"/><rect x="74" y="46" width="70" height="10" rx="5" fill="' + MUT + '" opacity=".35"/>' +
        '<ellipse cx="128" cy="86" rx="30" ry="18" fill="none" stroke="#d93025" stroke-width="4"/><circle cx="54" cy="96" r="18" fill="' + A + '"/><path d="M45 89h18v11h-11l-5 4z" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/>') },
    { t: 'An endless page', d: 'Every note is now an endless page. Pinch to zoom, move with two fingers, twist to turn it. Tap with two fingers to undo, three to redo. The zoom button has Fit everything, Zoom into an area and a Navigator map.',
      a: art('<rect x="20" y="14" width="200" height="112" rx="14" fill="' + SURF + '" stroke="' + RULE + '"/><g transform="rotate(-8 120 70)"><rect x="70" y="34" width="100" height="72" rx="8" fill="' + SOFT + '" stroke="' + A + '" stroke-width="2"/><path d="M84 84c10-14 20 6 30-4s16-10 24 0" fill="none" stroke="' + INKC + '" stroke-width="3.5" stroke-linecap="round"/></g>' +
        '<circle cx="54" cy="104" r="9" fill="' + A + '" opacity=".35"/><circle cx="186" cy="38" r="9" fill="' + A + '" opacity=".35"/><path d="M60 98l14-12M180 44l-14 12" stroke="' + A + '" stroke-width="3" stroke-linecap="round"/>') },
    { t: 'Sign in once, stay signed in', d: 'Serendipity now keeps you signed in. The cloud at the top shows a tick when every note is in your Google Drive, and only asks for you when something needs you.',
      a: art('<rect x="40" y="18" width="160" height="104" rx="16" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M92 86h52a16 16 0 002.4-31.8A24 24 0 0099 48.6 19 19 0 0092 86z" fill="' + SOFT + '" stroke="' + A + '" stroke-width="3"/><path d="M105 67l9 9 17-18" fill="none" stroke="' + A + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>') },
    { t: 'A real sketchbook', d: 'Tap the pen at the top of a note. Pick a tool in the first row; its settings appear right under it: five pens, any colour, size and opacity.',
      a: art('<rect x="20" y="16" width="200" height="30" rx="10" fill="' + SURF + '" stroke="' + RULE + '"/>' + [0, 1, 2, 3, 4, 5].map(function (i) { return '<circle cx="' + (42 + i * 31) + '" cy="31" r="7" fill="' + (i === 1 ? A : MUT) + '" opacity="' + (i === 1 ? 1 : .35) + '"/>'; }).join('') +
        '<rect x="20" y="52" width="200" height="24" rx="8" fill="' + SOFT + '"/>' + ['ink', '#c0392b', Y, '#2f855a', '#2b6cb0', '#7e57c2'].map(function (c, i) { return '<circle cx="' + (38 + i * 22) + '" cy="64" r="7" fill="' + (c === 'ink' ? INKC : c) + '"/>'; }).join('') +
        '<path d="M30 110c20-22 34 8 52-6s26-18 40 0 30 12 44-4 26-10 44 2" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/><path d="M34 124h170" stroke="' + Y + '" stroke-width="10" stroke-linecap="round" opacity=".55"/>') },
    { t: 'Erase, lasso, nudge', d: 'Erase whole strokes or slice through them. Circle strokes with the lasso to move, resize, rotate, duplicate or group them. Nudge and Smooth reshape lines within a reach you choose.',
      a: art('<path d="M30 60c30-30 60 20 90 0s60-20 90 10" fill="none" stroke="' + INKC + '" stroke-width="5" stroke-linecap="round"/><circle cx="118" cy="59" r="16" fill="none" stroke="' + MUT + '" stroke-dasharray="4 4"/>' +
        '<ellipse cx="120" cy="104" rx="70" ry="24" fill="none" stroke="' + A + '" stroke-width="2.5" stroke-dasharray="7 5"/><path d="M80 104c12-12 26 8 40-2s22-8 34 2" fill="none" stroke="' + INKC + '" stroke-width="4" stroke-linecap="round"/>') },
    { t: 'Fill and layers', d: 'Tap inside a closed shape to fill it; the colour tucks under your lines. Work in layers with opacity, blend modes, hiding, locking and masking.',
      a: art('<rect x="44" y="40" width="100" height="78" rx="6" fill="' + SOFT + '" stroke="' + RULE + '"/><rect x="62" y="28" width="100" height="78" rx="6" fill="' + SURF + '" stroke="' + RULE + '"/><rect x="80" y="16" width="100" height="78" rx="6" fill="' + SURF + '" stroke="' + A + '" stroke-width="2"/>' +
        '<path d="M100 40h60l-8 40h-46z" fill="' + Y + '" stroke="' + INKC + '" stroke-width="3" stroke-linejoin="round"/>') },
    { t: 'Folders and labels in the menu', d: 'Tap ☰ for your folders and labels. Choose a default folder for new notes, and pick what the app opens to in Settings: all notes, the default folder, or where you left off.',
      a: art('<rect x="30" y="14" width="96" height="112" rx="12" fill="' + SURF + '" stroke="' + RULE + '"/>' + [0, 1, 2, 3].map(function (i) { return '<rect x="42" y="' + (30 + i * 22) + '" width="14" height="11" rx="3" fill="' + A + '" opacity="' + (i === 1 ? 1 : .45) + '"/><rect x="62" y="' + (32 + i * 22) + '" width="' + [48, 38, 52, 30][i] + '" height="7" rx="3.5" fill="' + MUT + '" opacity=".5"/>'; }).join('') +
        '<rect x="136" y="30" width="76" height="40" rx="10" fill="' + SOFT + '"/><rect x="136" y="78" width="76" height="40" rx="10" fill="' + SOFT + '"/>') },
    { t: 'Back works like an app', d: 'The back button steps back through the folders and labels you visited. On the first screen, press back twice to leave.',
      a: art('<rect x="70" y="14" width="100" height="112" rx="16" fill="' + SURF + '" stroke="' + RULE + '"/><path d="M128 56l-18 14 18 14" fill="none" stroke="' + A + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><rect x="88" y="100" width="64" height="12" rx="6" fill="' + MUT + '" opacity=".35"/>') }
  ];
  // The guide: every update so far, as a page of cards to look around (newest first). Nothing is saved unless you write in it.
  function openGuide() {
    var n = newDraft('Serendipity: all updates and how to use it', '');
    n.labels = []; n.page = 'dots';
    var COLS = 3, CW = 560, GAP = 60, colY = [0, 0, 0];
    n.boxes = [{ id: 'b0', x: 0, y: 0, w: CW * COLS + GAP * (COLS - 1), md: '## All updates, newest first\n\nPinch to zoom out and see them all. Short moving pictures of each tool are coming here next.' }];
    colY = [170, 170, 170];
    SLIDES.forEach(function (sl, k) {
      var c = k % COLS, md = '### ' + sl.t + '\n\n' + sl.d, h = 90 + Math.ceil(sl.d.length / 62) * 26;
      n.boxes.push({ id: 'b' + (k + 1), x: c * (CW + GAP), y: colY[c], w: CW, md: md });
      colY[c] += h + GAP;
    });
    n.body = n.boxes.map(function (b) { return b.md; }).join('\n\n');
    openNote(n, true);
  }
  function whatsNew(force) {
    var seen = PREF.seenVersion;
    if (!force && seen === CFG.VERSION) return;
    var first = !seen && !Drive.signedInBefore() && !live().length;
    var i = 0, el = $('whatsNew');
    // Only the last three updates (3.21); everything else is in the guide, one tap away.
    var SL = first ? SLIDES : SLIDES.slice(0, 3);
    function draw(dir) {
      var sl = SL[i], SLIDES = SL;
      el.innerHTML = '<div class="wn-card" role="dialog" aria-modal="true" aria-label="What’s new">' +
        '<div class="wn-top">' + (i === 0 ? '<span class="wn-kicker">' + (first ? 'Welcome to Serendipity' : 'What’s new in ' + esc(CFG.VERSION)) + '</span>' : '<span class="wn-kicker">' + (i + 1) + ' of ' + SLIDES.length + '</span>') +
        '<button type="button" class="wn-skip" data-wn="done">Skip</button></div>' +
        '<div class="wn-slide ' + (dir || '') + '">' + sl.a + '<h2>' + esc(sl.t) + '</h2><p>' + esc(sl.d) + '</p></div>' +
        '<div class="wn-foot"><div class="wn-dots">' + SLIDES.map(function (x, k) { return '<i' + (k === i ? ' class="on"' : '') + '></i>'; }).join('') + '</div>' +
        (i > 0 ? '<button type="button" data-wn="prev">Back</button>' : '') +
        '<button type="button" class="primary" data-wn="' + (i === SLIDES.length - 1 ? 'done' : 'next') + '">' + (i === SLIDES.length - 1 ? 'Start writing' : 'Next') + '</button></div>' +
        '<button type="button" class="wn-all" data-wn="guide">All updates and how to use the app ›</button></div>';
    }
    function close() { el.classList.add('hidden'); el.innerHTML = ''; PREF.seenVersion = CFG.VERSION; savePref(); }
    S.closeWhatsNew = close; S.sheetState = history.state;
    el.onclick = function (e) {
      var b = e.target.closest('[data-wn]');
      if (!b) { if (e.target === el) close(); return; }
      if (b.dataset.wn === 'done') return close();
      if (b.dataset.wn === 'guide') { close(); return openGuide(); }
      if (b.dataset.wn === 'next' && i < SL.length - 1) { i++; draw('from-right'); }
      if (b.dataset.wn === 'prev' && i > 0) { i--; draw('from-left'); }
    };
    var sx = null;
    el.onpointerdown = function (e) { sx = e.clientX; };
    el.onpointerup = function (e) {
      if (sx == null) return; var dx = e.clientX - sx; sx = null;
      if (dx < -50 && i < SL.length - 1) { i++; draw('from-right'); }
      if (dx > 50 && i > 0) { i--; draw('from-left'); }
    };
    draw(); el.classList.remove('hidden');
  }

  // ---------- Feedback: saved as notes in "Feedback" (or an older "Bug reports"), with the annotated picture and the details ----------
  if (window.QNBug) {
    QNBug.context = function () {
      var v = S.canvas && S.canvas.viewOps ? S.canvas.viewOps.info() : null, st = sync.status();
      return {
        'On screen': S.view === 'note' ? 'a note' + (S.cur && S.cur.title ? ' (“' + S.cur.title + '”)' : '') : 'notes list',
        'Folder': S.folder ? pathOf(S.folder).map(function (f) { return f.name; }).join(' / ') : 'All notes',
        'Label': S.label || '', 'Search': S.q || '',
        'Tool': S.view === 'note' ? PREF.tool + (PREF.tool === 'pen' ? ' (' + INKOPT.pen.b + ')' : '') + (PREF.showTools ? '' : ', tools hidden') : '',
        'View': v ? Math.round(v.z * 100) + '% zoom, turned ' + Math.round(v.r * 180 / Math.PI) + '°' + (v.scroll ? ', Scroll mode' : '') : '',
        'Note': S.cur ? S.cur.id + ', ' + (S.cur.boxes || []).length + ' text boxes, ' + (N.hasInk(S.cur) ? 'has drawing' : 'no drawing') : '',
        'Sync': health(st).text,
        'Sign-in': Drive.demo ? 'demo' : Drive.lasting && Drive.lasting() ? 'lasting' : Drive.signedIn() ? 'one hour' : 'signed out',
        'Smoothness': Meter.summary(),
        'Notes on phone': live().length + (st.waiting.length ? ', ' + st.waiting.length + ' waiting' : '')
      };
    };
    async function saveFeedbackInDrive(r) {
      var md = r.text || '(no description)';
      var kindName = { problem: 'Problem', idea: 'Idea', question: 'Question' }[r.kind] || 'Feedback';
      var title = kindName + ': ' + md.split(/\s+/).slice(0, 7).join(' ').replace(/[\n#]/g, ' ').slice(0, 60);
      var img = '';
      if (r.png && navigator.onLine && Drive.signedIn()) {
        try {
          var name = 'feedback-' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '-' + N.shortId() + '.png';
          var made = await Drive.upload(name, await attachmentsFolder(), r.png, 'image/png');
          var map = await attachments(); map[name] = made.id; imgCache[name] = URL.createObjectURL(r.png);
          img = '![](Attachments/' + encodeURIComponent(name) + ')';
        } catch (e) { img = ''; }
      }
      if (!img && r.small) img = '![](' + r.small + ')';
      var body = md + (img ? '\n\n' + img : '') + '\n\n### Details\n\n```\n' + r.details + '\n```';
      // The "Feedback" folder (made the first time, when online). Feedback saved before 3.4 went to "Bug reports"; keep using it.
      var folder = null, fname = 'Feedback', t = tree();
      ['Bug reports', 'Feedback'].forEach(function (nm) { Object.keys(t).forEach(function (k) { if (t[k].name === nm && t[k].parentId === rootId()) { folder = k; fname = nm; } }); });
      if (!folder && navigator.onLine && Drive.signedIn() && rootId()) { try { folder = await sync.createFolder('Feedback', rootId()); } catch (e) {} }
      var n = newDraft(title, body);
      n.labels = ['feedback']; n.folderId = folder || null;
      touchNote(n); store.put(n); sync.schedule(1500); renderStatus();
      if (S.view === 'list') renderList();
      return fname;
    }

    // ---- Feedback to the developer: sent through the sign-in helper into a private GitHub repository, and the
    // developer's replies shown here. Each install has a random ID it keeps to itself. ----
    function feedbackId() {
      var id = null; try { id = localStorage.getItem('qn-iid'); } catch (e) {}
      if (!id) {
        var a = crypto.getRandomValues(new Uint8Array(16));
        id = Array.from(a, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        try { localStorage.setItem('qn-iid', id); } catch (e) {}
      }
      return id;
    }
    function fbGet(k) { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch (e) { return []; } }
    function fbPut(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
    async function fbPost(path, data) {
      if (!CFG.TOKEN_SERVER || Drive.demo) { var e0 = new Error('no_server'); e0.code = 'no_server'; throw e0; }
      var res = await fetch(CFG.TOKEN_SERVER + '/feedback/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ iid: feedbackId() }, data)) });
      var j = await res.json().catch(function () { return {}; });
      if (!res.ok) { var e = new Error(j.error_description || j.error || ('HTTP ' + res.status)); e.code = res.status === 404 || res.status === 501 ? 'no_server' : j.error; throw e; }
      return j;
    }
    function blobB64(blob) {
      return new Promise(function (ok, bad) { var fr = new FileReader(); fr.onload = function () { ok(String(fr.result).split(',')[1] || ''); }; fr.onerror = bad; fr.readAsDataURL(blob); });
    }
    function fbTitle(r) {
      var md = String(r.text || '').trim();
      return md ? md.split(/\s+/).slice(0, 9).join(' ').replace(/[\n#]/g, ' ').slice(0, 80) : 'Feedback (a drawing)';
    }
    async function sendFeedback(item) {
      var res = await fbPost('send', item);
      var list = fbGet('qn-fb'); list.push({ issue: res.issue, title: item.title, at: new Date().toISOString(), seen: 0 }); fbPut('qn-fb', list);
      return res.issue;
    }
    // Feedback that couldn't go out (offline) waits here, with a smaller picture, and goes with the next chance.
    async function flushFeedback() {
      var out = fbGet('qn-fb-out'); if (!out.length || !navigator.onLine) return;
      var left = [];
      for (var i = 0; i < out.length; i++) { try { await sendFeedback(out[i]); } catch (e) { if (e.code !== 'no_server') left.push(out[i]); } }
      fbPut('qn-fb-out', left);
    }
    QNBug.save = async function (r) {
      var item = { title: fbTitle(r), text: r.text || '', details: r.details };
      try {
        if (r.png && r.png.size < 4000000) { item.image = await blobB64(r.png); item.imageType = 'png'; }
        else if (r.small) { item.image = r.small.split(',')[1]; item.imageType = 'jpeg'; }
        await sendFeedback(item); fbChecked = 0;
        toast('Sent to the developer. Replies will show up here.', null, null, 4000);
        return;
      } catch (e) {
        if (e.code !== 'no_server') { // offline or a hiccup: send it later, and keep a copy in Drive meanwhile
          if (r.small) item.image = r.small.split(',')[1], item.imageType = 'jpeg'; else delete item.image;
          var out = fbGet('qn-fb-out'); out.push(item); fbPut('qn-fb-out', out.slice(-5));
        }
        var fname = await saveFeedbackInDrive(r);
        toast(e.code === 'no_server' ? 'Saved in your “' + fname + '” folder.' : 'Couldn’t send it yet; it will go when you’re online. A copy is in “' + fname + '”.', null, null, 4500);
      }
    };
    // (3.62, #242) Settings › Usage › Send summary now: a feedback issue labelled "usage" in the private feedback repository (never the public app repository).
    QNBug.sendUsage = async function (text) {
      var d = new Date();
      await fbPost('send', { title: 'Usage summary · ' + CFG.VERSION + ' · ' + d.toISOString().slice(0, 10), text: text, label: 'usage',
        details: 'Usage summary, sent from Settings › Usage · ' + d.toString().slice(0, 24) + '\nSerendipity ' + CFG.VERSION + '\nDevice: ' + navigator.userAgent + '\nScreen: ' + innerWidth + '×' + innerHeight + ' @' + (window.devicePixelRatio || 1) + 'x' });
    };
    // Replies: checked when the app opens and comes back to the front (at most every few minutes).
    var fbChecked = 0;
    async function checkReplies(force) {
      var list = fbGet('qn-fb'); if (!list.length || !navigator.onLine || Drive.demo) return null;
      if (!force && Date.now() - fbChecked < 4 * 60 * 1000) return S.fbConvos || null;
      fbChecked = Date.now();
      var res; try { res = await fbPost('inbox', { issues: list.map(function (x) { return x.issue; }) }); } catch (e) { return null; }
      var unread = 0;
      (res.conversations || []).forEach(function (c) {
        var rec = list.filter(function (x) { return x.issue === c.issue; })[0] || {};
        var dev = c.messages.filter(function (m) { return m.from === 'dev'; }).length;
        c.unread = Math.max(0, dev - (rec.seen || 0)) + (c.state === 'closed' && !rec.closedSeen ? 1 : 0);
        unread += c.unread;
      });
      S.fbConvos = res.conversations || [];
      QNBug.badge(unread > 0);
      if (unread && !force) { // (3.79.1, #294) the message shows at most twice for the same answers, then stays quiet until a new answer comes; the dot on the feedback button stays
        var sig = 0, nag = { sig: 0, n: 0 };
        (res.conversations || []).forEach(function (c) { sig += c.messages.filter(function (m) { return m.from === 'dev'; }).length + (c.state === 'closed' ? 1 : 0); });
        try { nag = JSON.parse(localStorage.getItem('qn-fbnag') || 'null') || nag; } catch (e) {}
        if (sig > nag.sig) nag = { sig: sig, n: 0 }; else if (sig < nag.sig) nag.sig = sig;
        if (nag.n < 2) { nag.n++; toast(unread === 1 ? 'The developer answered your feedback' : 'The developer answered your feedback (' + unread + ')', 'Read', function () { repliesSheet(); }, 9000); }
        try { localStorage.setItem('qn-fbnag', JSON.stringify(nag)); } catch (e) {}
      }
      return S.fbConvos;
    }
    function msgHtml(m) { return '<div class="fbm ' + (m.from === 'me' ? 'me' : 'dev') + '">' + esc(m.text).replace(/\n/g, '<br>') + '<small>' + (m.from === 'me' ? 'You' : 'Developer') + ' · ' + new Date(m.at).toLocaleDateString() + '</small></div>'; }
    async function repliesSheet() {
      openSheet('<h2>Your feedback</h2><p class="where">Loading…</p><div class="row"><button type="button" data-act="close">Close</button></div>');
      var convos = await checkReplies(true);
      var list = fbGet('qn-fb');
      if (!list.length) { openSheet('<h2>Your feedback</h2><p>Nothing sent yet. Touch the round feedback button at the side of the screen to point at a problem or an idea.</p><div class="row"><button type="button" data-act="close">Close</button></div>'); return; }
      if (!convos) { openSheet('<h2>Your feedback</h2><p>Couldn’t reach the developer’s inbox. Try again when you’re online.</p><div class="row"><button type="button" data-act="close">Close</button></div>'); return; }
      var html = '<h2>Your feedback</h2>' + convos.slice().reverse().map(function (c) {
        return '<div class="fbc' + (c.unread ? ' new' : '') + '"><div class="fbh"><b>' + esc(c.title) + '</b><small>' + new Date(c.at).toLocaleDateString() + ' · ' + (c.state === 'closed' ? 'Resolved' : 'Open') + '</small></div>' +
          (c.messages.length ? c.messages.map(msgHtml).join('') : '<p class="where" style="margin:6px 0">No reply yet.</p>') +
          '<div class="fbr"><textarea data-fbr="' + c.issue + '" rows="1" placeholder="Reply"></textarea><button type="button" data-act="fbsend" data-i="' + c.issue + '">Send</button></div></div>';
      }).join('') + '<div class="row"><button type="button" data-act="close">Close</button></div>';
      openSheet(html, async function (act, b) {
        if (act !== 'fbsend') return;
        var ta = $('sheet').querySelector('[data-fbr="' + b.dataset.i + '"]'), text = ta.value.trim(); if (!text) return ta.focus();
        b.disabled = true; b.textContent = 'Sending…';
        try { await fbPost('reply', { issue: +b.dataset.i, text: text }); repliesSheet(); }
        catch (e) { b.disabled = false; b.textContent = 'Send'; toast('Couldn’t send: ' + e.message, null, null, 4000); }
      });
      // Everything shown counts as read.
      list.forEach(function (rec) {
        var c = convos.filter(function (x) { return x.issue === rec.issue; })[0]; if (!c) return;
        rec.seen = c.messages.filter(function (m) { return m.from === 'dev'; }).length; if (c.state === 'closed') rec.closedSeen = true;
      });
      fbPut('qn-fb', list); QNBug.badge(false);
    }
    S.repliesSheet = repliesSheet;
    setTimeout(function () { flushFeedback().then(function () { checkReplies(); }); }, 6000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') checkReplies(); });
    window.addEventListener('online', function () { flushFeedback().then(function () { checkReplies(); }); });
    QNBug.show(PREF.bugBtn !== false); dockFeedback();
  }

  // ---------- Start: the notes grid ----------
  (async function start() {
    var saved = await store.load();
    saved.forEach(function (n) { notes[n.id] = n; });
    S.folder = startFolder();
    try { history.replaceState({ v: 'exit' }, ''); history.pushState(navState(), ''); } catch (e) {}
    showList();
    // (3.29) Back in the note (and its tabs) you were in when the app was left.
    if (TABS.inNote && TABS.cur && notes[TABS.cur] && !notes[TABS.cur].deleted && !new URLSearchParams(location.search).has('text')) openNote(notes[TABS.cur]);

    // Android "Share to Serendipity": arrives as ?title=…&text=…&url=…
    var p = new URLSearchParams(location.search);
    if (p.has('text') || p.has('url') || p.has('title')) {
      var url = p.get('url') || '', text = p.get('text') || '';
      if (url && text.indexOf(url) < 0) text = (text ? text + '\n\n' : '') + url;
      try { history.replaceState(navState(), '', location.pathname); } catch (e) {}
      var shared = newDraft(p.get('title') || '', text);
      openNote(shared); touchNote(shared);
    }

    if (Drive.demo) await Drive.signIn();
    await Drive.ready; // back from Google's sign-in page: finish signing in first
    var err = Drive.takeSignInError && Drive.takeSignInError();
    if (err) toast(err);
    // Ask the phone to keep this app's data even when storage runs low.
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    renderStatus();
    var t0 = Date.now(), first = sync.run({ pull: true });
    if (first && first.then) first.then(function () { // a note that was only in Drive yet: open it once it has come in
      var n = TABS.inNote && TABS.cur && noteById(TABS.cur);
      if (n && S.view === 'list' && !S.cur && Date.now() - t0 < 10000) openNote(n);
    }).catch(function () {});
    setTimeout(function () { if (S.view === 'list') whatsNew(false); }, 700);
    setTimeout(function () { recSweep().catch(function () {}); }, 30000); // (3.71) old voice recordings, if chosen
    // (3.62, #242) Usage analytics (usage.js): on unless switched off in Settings › Usage.
    if (window.QNUsage) {
      QNUsage.start({
        on: function () { return PREF.usage !== false; },
        ctx: function () {
          var r = document.documentElement;
          return { dev: devClass(), orient: innerWidth > innerHeight ? 'land' : 'port', layout: PREF.tl || 'rail', skin: r.dataset.skin || PREF.skin || 'paper', shade: r.dataset.shade || PREF.shade || 'auto',
            screen: Math.round(innerWidth / 100) * 100 + 'x' + Math.round(innerHeight / 100) * 100, online: navigator.onLine ? 'on' : 'off', motion: r.dataset.motion || PREF.motion || 'gentle', input: coarse ? 'touch' : 'pointer',
            ws: (PREF.tl || 'rail') === 'ws' ? wsCur() : '', tool: PREF.tool, view: S.view };
        },
        view: function () { return S.canvas && S.canvas.viewOps ? S.canvas.viewOps.info() : null; },
        pref: function () { return PREF; },
        shape: function () {
          var n = S.cur; if (!n) return null;
          var o = { boxes: (n.boxes || []).length, cards: (n.boxes || []).filter(function (b) { return b.st; }).length, connectors: (n.links || []).length };
          try { var sh = S.canvas && S.canvas.ink().shape(); if (sh) Object.keys(sh).forEach(function (k) { o[k] = sh[k]; }); } catch (e) {}
          return o;
        }
      });
      var usageT = setInterval(function () { // said once, when the notes screen is showing (never over a drawing)
        if (PREF.usageSeen || PREF.usage === false) return clearInterval(usageT);
        if (S.view === 'list' && $('whatsNew').classList.contains('hidden') && $('sheetBack').classList.contains('hidden')) {
          PREF.usageSeen = true; savePref(); clearInterval(usageT);
          toast('Serendipity counts how it is used (never what you write or draw), on this device only. Settings › Usage shows what, and turns it off.', 'Usage', function () { usageSheet(); }, 12000);
        }
      }, 8000);
    }
  })();

})();
