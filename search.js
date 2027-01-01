// Serendipity: search across every note on this device. Free, instant and offline.
// Matches word forms (plan, plans, planning), small typos (recieve -> receive), "exact phrases",
// and ranks titles and labels above body text and recent notes above old ones.
(function () {
  'use strict';
  var N = window.Notes;

  function norm(s) { return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, ''); }
  function stem(w) {
    if (w.length <= 3) return w;
    return w.replace(/(ational|tional)$/, 'tion').replace(/(ies|ied)$/, 'y').replace(/(sses)$/, 'ss')
      .replace(/(ingly|edly)$/, '').replace(/(ing|ings)$/, '').replace(/(ed|er|ers)$/, '').replace(/(ly)$/, '')
      .replace(/(ment|ments|ness)$/, '').replace(/([^s])s$/, '$1').replace(/(.)\1$/, '$1') || w;
  }
  function words(s) { return norm(s).match(/[a-z0-9ऀ-ॿ]+/g) || []; }
  function near(a, b) { // at most one edit apart (for typos), only for words of 5+ letters
    if (Math.abs(a.length - b.length) > 1 || a.length < 5) return false;
    var i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++; else if (b.length > a.length) j++;
      else if (a[i + 1] === b[j] && a[i] === b[j + 1]) { i += 2; j += 2; } else { i++; j++; }
    }
    return edits + (a.length - i) + (b.length - j) <= 1;
  }
  function parseQuery(q) {
    var phrases = [], rest = String(q || '').replace(/"([^"]+)"/g, function (_, p) { phrases.push(norm(p).trim()); return ' '; });
    var terms = words(rest).filter(function (w) { return w.length > 1 || /\d/.test(w); });
    return { phrases: phrases.filter(Boolean), terms: terms, stems: terms.map(stem) };
  }

  // Index is rebuilt per note only when the note changes (cached by its version).
  var cache = {};
  function indexOf(n) {
    var key = n.id, sig = n.v + ':' + n.updated + ':' + (n.title || '').length + ':' + (n.body || '').length;
    if (cache[key] && cache[key].sig === sig) return cache[key];
    var text = N.plainText(n.body || '');
    var ix = {
      sig: sig, text: text, ntext: norm(text), ntitle: norm(n.title), nlabels: norm((n.labels || []).join(' ')),
      title: {}, body: {}, labels: {}
    };
    words(n.title).forEach(function (w) { ix.title[stem(w)] = 1; });
    words(text).forEach(function (w) { var s = stem(w); ix.body[s] = (ix.body[s] || 0) + 1; });
    words((n.labels || []).join(' ')).forEach(function (w) { ix.labels[stem(w)] = 1; });
    ix.vocab = Object.keys(ix.body).concat(Object.keys(ix.title));
    cache[key] = ix;
    return ix;
  }

  function score(n, q) {
    var ix = indexOf(n), s = 0, matched = [];
    for (var i = 0; i < q.phrases.length; i++) {
      var ph = q.phrases[i];
      var inT = ix.ntitle.indexOf(ph) > -1, inB = ix.ntext.indexOf(ph) > -1;
      if (!inT && !inB) return null;
      s += (inT ? 12 : 0) + (inB ? 6 : 0); matched.push(ph);
    }
    for (var k = 0; k < q.stems.length; k++) {
      var st = q.stems[k], raw = q.terms[k], got = 0;
      if (ix.title[st]) got += 8;
      if (ix.labels[st]) got += 5;
      if (ix.body[st]) got += 3 + Math.min(3, ix.body[st]);
      if (!got && raw.length >= 3) { // the start of a word: "marg" finds "margins"
        if (ix.vocab.some(function (v) { return v.indexOf(st) === 0; })) got += 2;
      }
      if (!got && raw.length >= 5) { // a small typo
        var fuzzy = ix.vocab.filter(function (v) { return near(v, st); })[0];
        if (fuzzy) { got += 1.5; matched.push(fuzzy); }
      }
      if (!got) return null; // every word must be found somewhere
      s += got; matched.push(st);
    }
    var days = (Date.now() - new Date(n.updated).getTime()) / 86400000;
    s += Math.max(0, 2 - Math.log10(1 + Math.max(0, days))); // a little lift for recent notes
    if (n.pinned) s += 1;
    return { score: s, matched: matched };
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  // A short piece of the note around the first match, with matches marked.
  function snippet(n, q, matched) {
    var ix = indexOf(n), text = ix.text.replace(/\s+/g, ' ').trim(), low = norm(text);
    var targets = q.phrases.concat(matched || []).filter(function (t, i, a) {
      return t && a.indexOf(t) === i && !q.phrases.some(function (p) { return p !== t && p.indexOf(t) > -1; });
    });
    var at = -1;
    targets.forEach(function (t) { var i = low.search(new RegExp('\\b' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))); if (i > -1 && (at < 0 || i < at)) at = i; });
    var start = Math.max(0, at - 50), piece = text.slice(start, start + 180);
    var html = esc(piece);
    targets.sort(function (a, b) { return b.length - a.length; }).forEach(function (t) {
      html = html.replace(new RegExp('(\\b' + esc(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[a-z0-9]*)', 'gi'), '<mark>$1</mark>');
    });
    return (start ? '…' : '') + html + (start + 180 < text.length ? '…' : '');
  }

  function run(notes, query) {
    var q = parseQuery(query);
    if (!q.phrases.length && !q.terms.length) return [];
    var out = [];
    notes.forEach(function (n) {
      var r = score(n, q);
      if (r) out.push({ note: n, score: r.score, snippet: snippet(n, q, r.matched) });
    });
    return out.sort(function (a, b) { return b.score - a.score; });
  }

  // Recent searches, kept on this device.
  function recent() { try { return JSON.parse(localStorage.getItem('qn-searches') || '[]'); } catch (e) { return []; } }
  function remember(q) {
    q = String(q || '').trim();
    if (q.length < 2) return;
    var list = [q].concat(recent().filter(function (x) { return x !== q; })).slice(0, 8);
    try { localStorage.setItem('qn-searches', JSON.stringify(list)); } catch (e) {}
  }
  function forget(q) { try { localStorage.setItem('qn-searches', JSON.stringify(recent().filter(function (x) { return x !== q; }))); } catch (e) {} }

  // ---------- (3.107) Bring in: a few words, or the words of a group, against every note and then against its single cards ----------
  // Other than run(): one word is enough, rare words count more, and the words of the group lift what suits it. CI: note id -> { sig,
  // k: its words (stems) }; DF: in how many notes each of them stands. ready() fills both in small pieces, so nothing waits for it.
  var CI = {}, DF = Object.create(null), CN = 0, VK = null;
  var COMMON = {}; ('a an the and or but of in on at by to for with from into as is are was were be been am it its he she they you i we his her him them us our your my me that this these those there here where when what which who whom how why no not never ever one two do does did done have has had than then so if up out off over only just more most much many some any every each all other another very can could will would should may might also about like get gets got go goes going make makes made see seen say says thing things way people ones own same even still again while until before after between through under above being because else something anything nothing really always often ' +
    'hai hain ho hota hoti tha thi the ka ki ke ko se me mein main mai hum tum aap aur ya ye yeh wo woh vo nahi nahin na kya kyun kyon kaise kab kahan jo jab tab to toh bhi hi par pe ek koi kuch sab kar karo karna kiya raha rahi rahe gaya gayi').split(' ').forEach(function (w) { COMMON[w] = 1; });
  function bagOf(n) { var ix = indexOf(n), o = {}; [ix.body, ix.title, ix.labels].forEach(function (m) { Object.keys(m).forEach(function (k) { o[k] = 1; }); }); return { sig: ix.sig, k: Object.keys(o) }; }
  function drop(id) { CI[id].k.forEach(function (k) { if (!--DF[k]) delete DF[k]; }); delete CI[id]; CN--; VK = null; }
  function ready(notes, ms) { // counts the notes for about ms; true: all of them are counted
    var t = performance.now(), live = {}, i, n, c;
    for (i = 0; i < notes.length; i++) {
      n = notes[i]; live[n.id] = 1; c = CI[n.id]; if (c && c.v === n.v && c.u === n.updated) continue; if (performance.now() - t > ms) return false;
      var b = bagOf(n); if (c) { if (c.sig === b.sig) { c.v = n.v; c.u = n.updated; continue; } drop(n.id); } b.v = n.v; b.u = n.updated; CI[n.id] = b; CN++; VK = null; b.k.forEach(function (k) { DF[k] = (DF[k] || 0) + 1; });
    }
    if (CN > notes.length) Object.keys(CI).forEach(function (id) { if (!live[id]) drop(id); });
    return true;
  }
  function rare(s) { return Math.log(1 + CN / (DF[s] || 1)); }
  function asked(q) { // the words typed: [[stem, how sure], ...] for each: the word itself, else words that begin with it, else one small mistake away
    var L = words(q).filter(function (w) { return w.length > 1 || /\d/.test(w); }), M = L.filter(function (w) { return !COMMON[w]; }), seen = {}; if (!M.length) M = L; if (!VK) VK = Object.keys(DF);
    return M.slice(0, 24).map(function (w) {
      var s = stem(w), o; if (seen[s]) return null; seen[s] = 1; if (DF[s]) return [[s, 1]];
      if (w.length > 2) { o = VK.filter(function (v) { return v.indexOf(s) === 0 || v.indexOf(w) === 0; }); if (o.length) return o.sort(function (a, b) { return DF[b] - DF[a]; }).slice(0, 12).map(function (v) { return [v, 0.7]; }); }
      if (w.length > 4) { o = VK.filter(function (v) { return near(v, s) || near(v, w); }); if (o.length) return o.slice(0, 6).map(function (v) { return [v, 0.5]; }); }
      return null;
    }).filter(Boolean);
  }
  function groupWords(texts) { // what a group is about: [{ s: the stem, w: as it is written }], the most telling first; only words other notes have too
    var m = {}; texts.forEach(function (t) { var one = {}; words(t).forEach(function (w) { if (w.length < 4 || COMMON[w] || /^\d+$/.test(w)) return; var s = stem(w); if (one[s]) return; one[s] = 1; if (!m[s]) m[s] = { s: s, w: w, n: 0 }; m[s].n++; }); });
    return Object.keys(m).map(function (k) { return m[k]; }).filter(function (x) { return DF[x.s] && DF[x.s] <= Math.max(6, CN * 0.12); }).sort(function (a, b) { return b.n * rare(b.s) - a.n * rare(a.s); }).slice(0, 8);
  }
  function fits(has, ttl, Q, G) { // how well a bag of words fits: s by what was typed, g by the group; m, u: the words found
    var r = { s: 0, g: 0, m: [], u: [] };
    Q.forEach(function (o) { var v = 0, w = null; o.forEach(function (q) { var x; if (has(q[0]) && (x = q[1] * rare(q[0]) * (ttl(q[0]) ? 1.5 : 1)) > v) { v = x; w = q[0]; } }); if (w) { r.s += v; r.m.push(w); } });
    G.forEach(function (s) { if (has(s)) { r.g += rare(s); r.u.push(s); } }); return r;
  }
  // parts(n): the cards of a note [{ title, text, … }]; none: the note is one card. Returns { hit, near }: cards with the words typed, and cards near the group.
  function cards(notes, q, G, parts, skip, max) {
    var Q = asked(q), A = [], B = [], hit = [], by = [], out = function (L, n) { return L.sort(function (a, b) { return b.v - a.v; }).slice(0, n); };
    notes.forEach(function (n) { if (!CI[n.id]) return; var ix = cache[n.id]; if (!ix) return; var has = function (s) { return ix.body[s] || ix.title[s] || ix.labels[s]; }, r = fits(has, function (s) { return ix.title[s]; }, Q, G); if (r.s) A.push({ n: n, v: r.s + r.g * 0.35 }); else if (r.g) B.push({ n: n, v: r.g }); });
    function open(L, typed, to) {
      L.forEach(function (x) {
        var ps = parts(x.n), got = 0; (ps.length ? ps : []).forEach(function (p) {
          if (!p.bag) { p.bag = {}; p.tb = {}; words(p.title).forEach(function (w) { p.tb[stem(w)] = p.bag[stem(w)] = 1; }); words(p.text).forEach(function (w) { p.bag[stem(w)] = 1; }); }
          var r = fits(function (s) { return p.bag[s]; }, function (s) { return p.tb[s]; }, Q, G), v = typed ? r.s && r.s + r.g * 0.35 : r.g; if (v) { got++; if (!skip(p)) to.push({ p: p, v: v, m: r.m, u: r.u }); }
        });
        if (!got) { var w = parts(x.n, true), ix = cache[x.n.id]; if (!skip(w)) { var r1 = fits(function (s) { return ix.body[s] || ix.title[s] || ix.labels[s]; }, function (s) { return ix.title[s]; }, Q, G); to.push({ p: w, v: x.v * (ps.length ? 0.6 : 1), m: r1.m, u: r1.u }); } } // the note as a whole: one card, or the words are in its name or its labels
      });
    }
    if (Q.length) open(out(A, 40), true, hit); if (!hit.length) open(out(B, 24), false, by);
    return { hit: out(hit, max + 1), near: out(by, 6), typed: Q.length };
  }
  // (3.108) Sparks: one card from outside. G: the group's words; o: { mix: { close, side, wild } how often each kind, skip(p), away(n): another
  // folder or time, last: kinds not to take now }. close: shares two words or more (the best few), side: exactly one, wild: none. { p, k, u } or null.
  function spark(notes, G, parts, o) {
    var L = { close: [], side: [], wild: [] }, w = {}, k, tries = 0;
    notes.forEach(function (n) { var ix = CI[n.id] && cache[n.id], g = 0, c = 0; if (!ix) return; G.forEach(function (s) { if (ix.body[s] || ix.title[s] || ix.labels[s]) { c++; g += rare(s); } }); L[c > 1 ? 'close' : c ? 'side' : 'wild'].push({ n: n, g: g }); });
    if (!L.close.length && L.side.length) L.close = L.side.slice();
    function mix(a) { for (var i = a.length - 1, j, x; i > 0; i--) { j = Math.random() * (i + 1) | 0; x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
    function bag(q) { if (!q.bag) { q.bag = {}; q.tb = {}; words(q.title).forEach(function (x) { q.tb[stem(x)] = q.bag[stem(x)] = 1; }); words(q.text).forEach(function (x) { q.bag[stem(x)] = 1; }); } return q.bag; }
    function good(q) { return !o.skip(q) && words(q.title + ' ' + q.text).filter(function (x) { return x.length > 2 && !COMMON[x] && !/^\d+$/.test(x); }).length > 2; } // enough to read
    function of(n) { var ps = parts(n); return ps.length ? ps : [parts(n, true)]; }
    function take(k) {
      var A = L[k], out = []; if (k === 'close') A = A.sort(function (a, b) { return b.g - a.g; }).slice(0, 24); else { A = mix(A.slice()); if (k === 'side') A = A.filter(function (x) { return o.away(x.n); }).concat(A.filter(function (x) { return !o.away(x.n); })); A = A.slice(0, 40); }
      for (var i = 0; i < A.length; i++) {
        mix(of(A[i].n).slice()).forEach(function (q) { var b = bag(q), u = G.filter(function (s) { return b[s]; }); if (!(k === 'wild' ? !u.length : u.length) || !good(q)) return; out.push({ p: q, k: k, u: u, g: u.reduce(function (a, s) { return a + rare(s); }, 0) }); });
        if (k !== 'close' && out.length) return out[0];
      }
      out.sort(function (a, b) { return b.g - a.g; }); return out.length ? out[Math.random() * Math.min(3, out.length) | 0] : null;
    }
    for (k in L) w[k] = L[k].length ? o.mix[k] || 0.001 : 0;
    while (tries++ < 3) { var sum = w.close + w.side + w.wild, r = Math.random() * sum, got; if (!sum) return null; for (k in w) { r -= w[k]; if (w[k] && r <= 0) break; } got = take(k); if (got) return got; w[k] = 0; }
    return null;
  }
  function marked(t, m, u, cut) { // the words, with what was typed marked and the group's words underlined; cut: about so many letters, round the first word found
    t = String(t || ''); var at = -1, re = /[\p{L}\p{N}\p{M}]+/gu, x, a = 0, h = '', k, M = {}, U = {}; m.forEach(function (s) { M[s] = 1; }); u.forEach(function (s) { U[s] = 1; });
    function kind(w) { var q = words(w)[0]; if (!q) return 0; var s = stem(q); return M[s] ? 1 : U[s] && !COMMON[q] ? 2 : 0; }
    if (cut && t.length > cut) { while ((x = re.exec(t))) if (kind(x[0]) === 1 || at < 0 && kind(x[0])) { at = x.index; if (kind(x[0]) === 1) break; } if (at > cut * 0.6) { a = at - 40; while (a > 0 && /\S/.test(t[a - 1])) a--; } var e = a + cut; while (e < t.length && /\S/.test(t[e])) e++; t = (a ? '\u2026' : '') + t.slice(a, e) + (e < t.length ? '\u2026' : ''); }
    re.lastIndex = 0; a = 0; while ((x = re.exec(t))) { k = kind(x[0]); if (!k) continue; h += esc(t.slice(a, x.index)) + (k === 1 ? '<mark>' : '<u>') + esc(x[0]) + (k === 1 ? '</mark>' : '</u>'); a = x.index + x[0].length; } return h + esc(t.slice(a));
  }

  window.QNSearch = { bring: { ready: ready, groupWords: groupWords, cards: cards, spark: spark, marked: marked, words: words, stem: stem }, run: run, recent: recent, remember: remember, forget: forget, stem: stem, near: near };
})();
