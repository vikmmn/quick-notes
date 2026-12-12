/* (3.44.1, #175) A small speed log, kept on this device (in memory, and in localStorage between visits), so that
   "it lags on my tablet" can be answered with numbers. It is added to the feedback report (bug.js), as a short
   summary: averages, the worst 5% and counts. It never holds note text, titles or where anything is drawn: only
   durations, counts and the device's own details.
   Cost: rec() is one write into a preallocated array (no objects, no strings, no logging). Nothing is read, sorted or
   written to storage until a report is made, the page is hidden, or a minute has passed with something new. */
(function () {
  var CAP = 200; // the last ~200 values of each kind
  var K = { frame: 0, ink: 1, redraw: 2, items: 3, long: 4, save: 5, sync: 6, loaf: 7, loafScript: 8, loafRender: 9, loafLayout: 10 };
  var NK = 11, KEY = 'qn-perf';
  var buf = [], pos = new Int32Array(NK), filled = new Int32Array(NK), total = new Float64Array(NK);
  for (var i = 0; i < NK; i++) buf.push(new Float32Array(CAP));
  var ctr = { redrawAll: 0, hoverPen: 0, hoverMouse: 0, tipShown: 0, tapName: 0, penEv: 0, penFrac: 0, penGapMs: 0, penGapN: 0 }; // plain counters
  var dirty = false, since = '', dev = {};
  // (3.44.4, #175) The log starts again when the app version changes, so a report only holds numbers from the version it names.
  var ver = String((window.APP_CONFIG || {}).VERSION || '?');
  // (3.44.2) which code the long frames were in: name -> [times, total ms, longest ms]. (3.44.4) 64 names; when full, the one
  // with the least time in all is folded into "(others)", so a new caller still gets its own line.
  var who = {}, whoN = 0, WHO_MAX = 64, OTHERS = '(others)';

  function rec(k, v) { // the only thing called while working: a few instructions
    var a = buf[k], p = pos[k];
    a[p] = v; pos[k] = p + 1 === CAP ? 0 : p + 1;
    if (filled[k] < CAP) filled[k]++;
    total[k]++; dirty = true;
  }
  function count(name) { ctr[name]++; dirty = true; }
  function add(name, v) { ctr[name] += v; dirty = true; }

  // ---- Keeping it between visits ----
  function oldestFirst(k) { var n = filled[k], a = buf[k], out = []; for (var j = 0; j < n; j++) out.push(Math.round(a[n < CAP ? j : (pos[k] + j) % CAP] * 10) / 10); return out; }
  function save() {
    if (!dirty) return; dirty = false;
    try {
      var d = []; for (var k = 0; k < NK; k++) d.push(oldestFirst(k));
      localStorage.setItem(KEY, JSON.stringify({ v: 1, ver: ver, since: since, d: d, t: Array.prototype.slice.call(total), c: ctr, dev: dev, w: who }));
    } catch (e) {}
  }
  function load() {
    var s = null; try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    if (!s || s.v !== 1) { since = new Date().toISOString().slice(0, 10); return; }
    dev = s.dev || {}; // the device's own details stay; everything measured is dropped when the version changed
    if (s.ver !== ver) { since = new Date().toISOString().slice(0, 10); dirty = true; return; }
    since = s.since || new Date().toISOString().slice(0, 10);
    (s.d || []).forEach(function (list, k) { if (k >= NK || !list) return; list.slice(-CAP).forEach(function (v) { buf[k][pos[k]] = +v || 0; pos[k] = pos[k] + 1 === CAP ? 0 : pos[k] + 1; if (filled[k] < CAP) filled[k]++; }); });
    (s.t || []).forEach(function (v, k) { if (k < NK) total[k] = +v || 0; });
    if (s.w && typeof s.w === 'object') for (var wk in s.w) if ((whoN < WHO_MAX || wk === OTHERS) && s.w[wk] && s.w[wk].length === 3) { who[wk] = [+s.w[wk][0] || 0, +s.w[wk][1] || 0, +s.w[wk][2] || 0]; if (wk !== OTHERS) whoN++; }
    if (s.c) for (var n in ctr) if (typeof s.c[n] === 'number') ctr[n] = s.c[n];
  }
  load();
  var saveT = setInterval(function () { if (dirty) { if (window.requestIdleCallback) requestIdleCallback(save, { timeout: 5000 }); else save(); } }, 60000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') save(); });
  window.addEventListener('pagehide', save);

  // ---- (3.44.2, #175) Long frames: where the time went. Chrome's long-animation-frame entries say, for each frame that took
  // over 50 ms, how long the scripts ran, how long drawing the page took, and which code ran (the name of the function
  // and its file; never any note content). Entries arrive in batches when the page is idle, only for slow frames. ----
  function tidy(t, n) { return String(t || '').split(/[?#]/)[0].split('/').pop().replace(/[^\w.$<>:-]/g, '?').slice(0, n); }
  // (3.44.3) The feedback picture itself is slow (a copy of the whole page is turned into a picture). The time it takes is
  // kept apart, so that it does not pass for the app being slow while drawing: bug.js says when it starts and ends.
  var qs = new Float64Array(8), qe = new Float64Array(8), qn = 0, qOpen = -1;
  function quietBegin() { qOpen = performance.now(); }
  function quietEnd() { if (qOpen < 0) return; qs[qn % 8] = qOpen; qe[qn % 8] = performance.now(); qn++; qOpen = -1; }
  function quiet(a, b) { if (qOpen >= 0 && b >= qOpen) return true; for (var j = 0; j < 8 && j < qn; j++) if (a < qe[j] && b > qs[j]) return true; return false; }
  function tag(t, n) { return String(t || '').replace(/[^\w.$#<>:-]/g, '?').slice(0, n); } // an element or timer name, e.g. BUTTON#saveBtn.onclick
  function seen(name, ms) {
    var w = who[name];
    if (!w) {
      if (whoN >= WHO_MAX) { // fold the least-time name into "(others)" to make room (runs only for a new name, at most once per slow frame)
        var low = null; for (var n in who) if (n !== OTHERS && (low === null || who[n][1] < who[low][1])) low = n;
        if (low !== null) {
          var o = who[OTHERS] || (who[OTHERS] = [0, 0, 0]), l = who[low];
          o[0] += l[0]; o[1] += l[1]; if (l[2] > o[2]) o[2] = l[2]; delete who[low]; whoN--; // "(others)" is not counted in whoN
        }
      }
      w = who[name] = [0, 0, 0]; if (name !== OTHERS) whoN++;
    }
    w[0]++; w[1] += ms; if (ms > w[2]) w[2] = ms;
  }
  try {
    if (window.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).indexOf('long-animation-frame') > -1) {
      new PerformanceObserver(function (list) {
        var es = list.getEntries();
        for (var e = 0; e < es.length; e++) {
          var en = es[e], sc = en.scripts || [], sum = 0, lay = 0, top = null;
          for (var q = 0; q < sc.length; q++) { sum += sc[q].duration; lay += sc[q].forcedStyleAndLayoutDuration || 0; if (!top || sc[q].duration > top.duration) top = sc[q]; }
          if (quiet(en.startTime, en.startTime + en.duration)) { seen('(while the feedback picture was made: not counted above)', en.duration); continue; }
          rec(K.loaf, en.duration); rec(K.loafScript, sum); rec(K.loafLayout, lay);
          rec(K.loafRender, en.renderStart ? Math.max(0, en.startTime + en.duration - en.renderStart) : 0);
          // what ran: how it was started (a click on a named button, a timer, a frame…), the file, the function and where in the file (character number)
          seen(top ? tidy(top.invokerType, 24) + ' ← ' + tag(top.invoker, 36) + ' ' + tidy(top.sourceURL, 24) + ':' + tidy(top.sourceFunctionName, 40) + '@' + (top.sourceCharPosition | 0) : '(no script: browser work)', en.duration);
        }
      }).observe({ type: 'long-animation-frame', buffered: true });
    }
  } catch (e) {}

  // ---- The device (model: only some browsers tell, and only when asked) ----
  try {
    var uad = navigator.userAgentData;
    if (uad && uad.getHighEntropyValues) uad.getHighEntropyValues(['model', 'platformVersion']).then(function (v) {
      if (v.model || v.platformVersion) { dev.model = v.model || ''; dev.os = (uad.platform || '') + ' ' + (v.platformVersion || ''); dirty = true; }
    }).catch(function () {});
  } catch (e) {}

  // ---- The summary for the feedback report ----
  function stat(k) {
    var n = filled[k]; if (!n) return null;
    var a = Array.prototype.slice.call(buf[k], 0, n).sort(function (x, y) { return x - y; }), sum = 0, j;
    for (j = 0; j < n; j++) sum += a[j];
    var m = Math.max(1, Math.ceil(n * 0.05)), top = 0; for (j = n - m; j < n; j++) top += a[j];
    return { n: n, avg: sum / n, top: top / m, max: a[n - 1], a: a };
  }
  function f(x) { return x >= 100 ? String(Math.round(x)) : (Math.round(x * 10) / 10).toString(); }
  function over(st, lim) { var c = 0; for (var j = 0; j < st.a.length; j++) if (st.a[j] > lim) c++; return c; }
  function line(label, k, unit, lim) {
    var s = stat(k); if (!s) return label + ': nothing recorded yet';
    return label + ': ' + s.n + ' values, average ' + f(s.avg) + unit + ', worst 5% average ' + f(s.top) + unit + ', highest ' + f(s.max) + unit +
      (lim ? ', ' + over(s, lim) + ' over ' + lim + unit : '') + ' (' + Math.round(total[k]) + ' in all)';
  }
  function summary() {
    var C = window.APP_CONFIG || {}, scr = window.screen || {};
    var lines = [
      'Speed log (kept on this device since ' + since + ', app ' + ver + ' only: it starts again with each new version; durations and counts only, no note text, titles or drawings)',
      'App ' + (C.VERSION || '?') + ' · ' + (dev.model ? 'model ' + dev.model + ' · ' : '') + (dev.os ? dev.os.trim() + ' · ' : '') + 'screen ' + (scr.width || '?') + '×' + (scr.height || '?') + ', window ' + innerWidth + '×' + innerHeight + ' @' + (window.devicePixelRatio || 1) + 'x · ' +
        (navigator.hardwareConcurrency || '?') + ' cores, ' + (navigator.deviceMemory || '?') + ' GB',
      line('Screen frames while drawing or touching', K.frame, ' ms', 34),
      line('Pen or finger to ink (worst delay in each stroke)', K.ink, ' ms', 16),
      line('Page redraws that took over 2 ms', K.redraw, ' ms', 0) + ' · ' + Math.round(ctr.redrawAll) + ' redraws of any size',
      line('Things on the page at those redraws', K.items, '', 0),
      line('Long tasks (the app busy over 50 ms)', K.long, ' ms', 0),
      line('Long frames (over 50 ms), whole frame', K.loaf, ' ms', 0),
      line('  of which scripts running', K.loafScript, ' ms', 0),
      line('  of which drawing the page (style, layout, paint)', K.loafRender, ' ms', 0),
      line('  of which forced layout inside scripts', K.loafLayout, ' ms', 0),
      line('Saving a note on the device', K.save, ' ms', 100),
      line('Syncing with Drive', K.sync, ' ms', 0),
      // (3.45.2, #210) Pen input as the browser delivers it: how many pen points, how many had a fraction of a pixel in their position (all whole numbers means the position is rounded to screen pixels), and the average time between points
      'Pen input while drawing: ' + Math.round(ctr.penEv) + ' points, ' + Math.round(ctr.penFrac) + ' with a fraction of a pixel in the position, ' + (ctr.penGapN ? (ctr.penGapMs / ctr.penGapN).toFixed(1) : 0) + ' ms between points on average',
      'Tool names on hover: pen hover seen ' + Math.round(ctr.hoverPen) + ' times, mouse ' + Math.round(ctr.hoverMouse) + ', names shown ' + Math.round(ctr.tipShown) + ', names on tap ' + Math.round(ctr.tapName)
    ];
    var names = Object.keys(who).sort(function (a, b) { return who[b][1] - who[a][1]; }).slice(0, 10);
    if (names.length) lines.push('Where long frames came from (code names only; times, total ms, longest ms):');
    names.forEach(function (n) { lines.push('  ' + n + ' · ' + who[n][0] + ' × · ' + Math.round(who[n][1]) + ' ms · ' + Math.round(who[n][2]) + ' ms'); });
    return lines;
  }
  window.QNPerf = { quietBegin: quietBegin, quietEnd: quietEnd, quiet: quiet, K: K, rec: rec, count: count, add: add, summary: summary, save: save, now: function () { return performance.now(); } };
})();
