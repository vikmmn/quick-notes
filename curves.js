// Serendipity (3.42): mathematical curves. A stroke may carry cv = { k: kind, c: [[x, y], …], w: [weights] (NURBS,
// T-spline), kn: [knots] (T-spline), cl: 1 (closed loop), pr: pressure, q3: ink strength }. Its points (p) are then
// worked out from cv, so the line keeps the brush's look but its shape comes only from its control points: a nudge
// moves a control point (or a straight line's end) instead of bending the line, and the eraser's slice leaves curves.
// Kinds:
//   line     straight lines through the points (two points: one straight line)
//   catmull  centripetal Catmull–Rom: a smooth curve through every point
//   bezier   cubic Bézier pieces: anchor, handle, handle, anchor, handle, handle, anchor…
//   bspline  cubic B-spline (uniform, clamped): the curve is pulled towards the points, ends on the first and last
//   nurbs    a B-spline whose points have weights (how hard each point pulls)
//   tspline  a NURBS with its own knots: adding a point inserts a knot, so the shape stays and only that part gets
//            finer control (on a single curve this is what T-splines' local refinement amounts to)
(function () {
  'use strict';
  var KINDS = [['line', 'Line', 'Straight lines from point to point'], ['catmull', 'Catmull-Rom', 'A smooth curve through every point'],
    ['bezier', 'Bézier', 'Anchors with handles, like Affinity\'s pen'], ['bspline', 'B-spline', 'Pulled smoothly towards the points'],
    ['nurbs', 'NURBS', 'A B-spline where each point has a weight (pull)'], ['tspline', 'T-spline', 'NURBS with local knots: adding a point keeps the shape']];
  var DEG = 3;
  function hyp(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
  function clone(cv) { return JSON.parse(JSON.stringify(cv)); }
  function spline(k) { return k === 'bspline' || k === 'nurbs' || k === 'tspline'; }
  function polyLen(c) { var L = 0; for (var i = 1; i < c.length; i++) L += hyp(c[i - 1], c[i]); return L; }

  // ---- Knots (clamped, uniform) ----
  function uniformKnots(n, p) { // n control points, degree p
    var kn = [], m = n + p + 1, inner = n - p;
    for (var i = 0; i < m; i++) kn.push(i <= p ? 0 : i >= n ? 1 : (i - p) / inner);
    return kn;
  }
  function degOf(n) { return Math.max(1, Math.min(DEG, n - 1)); }
  // A closed spline: the first points repeat at the end, with even (unclamped) knots.
  function splineSetup(cv) {
    var c = cv.c, n = c.length, w = cv.w && cv.w.length === n ? cv.w : null;
    if (cv.cl && n >= 3) {
      var p = Math.min(DEG, n - 1), P = c.concat(c.slice(0, p)), W = w ? w.concat(w.slice(0, p)) : null, N = P.length, kn = [];
      for (var i = 0; i < N + p + 1; i++) kn.push(i);
      return { P: P, W: W, kn: kn, p: p, t0: kn[p], t1: kn[N] };
    }
    var pd = degOf(n), kn2 = cv.kn && cv.kn.length === n + pd + 1 ? cv.kn : uniformKnots(n, pd);
    return { P: c, W: w, kn: kn2, p: pd, t0: kn2[pd], t1: kn2[n] };
  }
  function findSpan(kn, p, n, t) { // n = number of control points
    if (t >= kn[n]) return n - 1;
    var lo = p, hi = n;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (t < kn[mid]) hi = mid; else lo = mid; }
    return lo;
  }
  function deBoor(S, t) { // the point at t (rational when there are weights)
    var p = S.p, P = S.P, W = S.W, kn = S.kn, n = P.length, k = findSpan(kn, p, n, t), d = [];
    for (var j = 0; j <= p; j++) { var q = P[k - p + j], w = W ? W[k - p + j] : 1; d.push([q[0] * w, q[1] * w, w]); }
    for (var r = 1; r <= p; r++) for (var j2 = p; j2 >= r; j2--) {
      var i = k - p + j2, den = kn[i + p - r + 1] - kn[i], a = den ? (t - kn[i]) / den : 0;
      d[j2] = [(1 - a) * d[j2 - 1][0] + a * d[j2][0], (1 - a) * d[j2 - 1][1] + a * d[j2][1], (1 - a) * d[j2 - 1][2] + a * d[j2][2]];
    }
    return [d[p][0] / d[p][2], d[p][1] / d[p][2]];
  }
  function basis(kn, p, n, t) { // all n basis functions at t (for fitting)
    var N = new Array(n).fill(0), k = findSpan(kn, p, n, t), B = [1], left = [], right = [];
    for (var j = 1; j <= p; j++) {
      left[j] = t - kn[k + 1 - j]; right[j] = kn[k + j] - t;
      var saved = 0, nb = [];
      for (var r = 0; r < j; r++) { var den = right[r + 1] + left[j - r], tmp = den ? B[r] / den : 0; nb[r] = saved + right[r + 1] * tmp; saved = left[j - r] * tmp; }
      nb[j] = saved; B = nb;
    }
    for (var i = 0; i <= p; i++) N[k - p + i] = B[i];
    return N;
  }

  // ---- Catmull–Rom (centripetal) ----
  function crSeg(p0, p1, p2, p3, steps, out) {
    var a = 0.5, t0 = 0, t1 = t0 + Math.pow(Math.max(1e-6, hyp(p0, p1)), a), t2 = t1 + Math.pow(Math.max(1e-6, hyp(p1, p2)), a), t3 = t2 + Math.pow(Math.max(1e-6, hyp(p2, p3)), a);
    for (var s = 1; s <= steps; s++) {
      var t = t1 + (t2 - t1) * s / steps;
      var A1 = lerp(p0, p1, (t - t0) / (t1 - t0)), A2 = lerp(p1, p2, (t - t1) / (t2 - t1)), A3 = lerp(p2, p3, (t - t2) / (t3 - t2));
      var B1 = lerp(A1, A2, (t - t0) / (t2 - t0)), B2 = lerp(A2, A3, (t - t1) / (t3 - t1));
      out.push(lerp(B1, B2, (t - t1) / (t2 - t1)));
    }
  }
  function bez(a, b, c, d, t) { var u = 1 - t; return [u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]]; }
  function stepsFor(len) { return Math.max(2, Math.min(64, Math.ceil(len / 3))); }

  // ---- The points of a curve, close enough together to look smooth at any zoom up to about 4× ----
  // Each sample also says which piece (seg) it belongs to and where along it (t), for inserting and breaking.
  function sampleT(cv) {
    var c = cv.c, n = c.length, out = [];
    if (!n) return out;
    if (n === 1) return [{ q: c[0].slice(0, 2), seg: 0, t: 0 }];
    var k = cv.k, cl = !!cv.cl && n >= 3;
    if (k === 'line') {
      var C = cl ? c.concat([c[0]]) : c;
      out.push({ q: C[0].slice(0, 2), seg: 0, t: 0 });
      for (var i = 1; i < C.length; i++) { // a few points along each straight piece, so brushes, slicing and hits behave as for a drawn line
        var ln = Math.max(1, Math.min(80, Math.ceil(hyp(C[i - 1], C[i]) / 6)));
        for (var j0 = 1; j0 <= ln; j0++) out.push({ q: j0 === ln ? C[i].slice(0, 2) : lerp(C[i - 1], C[i], j0 / ln), seg: i - 1, t: j0 / ln });
      }
      return out;
    }
    if (k === 'catmull') {
      var Pt = cl ? [c[n - 1]].concat(c, [c[0], c[1]]) : [lerp(c[0], c[1], -1)].concat(c, [lerp(c[n - 1], c[n - 2], -1)]);
      out.push({ q: c[0].slice(0, 2), seg: 0, t: 0 });
      var segs = cl ? n : n - 1;
      for (var s = 0; s < segs; s++) {
        var tmp = [], sn = stepsFor(hyp(Pt[s + 1], Pt[s + 2]));
        crSeg(Pt[s], Pt[s + 1], Pt[s + 2], Pt[s + 3], sn, tmp);
        tmp.forEach(function (q, j) { out.push({ q: q, seg: s, t: (j + 1) / sn }); });
      }
      return out;
    }
    if (k === 'bezier') {
      var Bc = c;
      if (cl && n >= 4 && (n - 1) % 3 === 0) Bc = c; // stored closed: the last anchor is the first one again
      out.push({ q: Bc[0].slice(0, 2), seg: 0, t: 0 });
      for (var b = 0; b + 3 < Bc.length; b += 3) {
        var bn = stepsFor(hyp(Bc[b], Bc[b + 1]) + hyp(Bc[b + 1], Bc[b + 2]) + hyp(Bc[b + 2], Bc[b + 3]));
        for (var j = 1; j <= bn; j++) out.push({ q: bez(Bc[b], Bc[b + 1], Bc[b + 2], Bc[b + 3], j / bn), seg: b / 3, t: j / bn });
      }
      if (out.length === 1) for (var e = 1; e < n; e++) out.push({ q: c[e].slice(0, 2), seg: 0, t: 1 }); // still being placed
      return out;
    }
    // B-spline, NURBS, T-spline
    var S = splineSetup(cv), total = Math.max(16, Math.min(900, Math.ceil(polyLen(S.P) / 2.5)));
    for (var m = 0; m <= total; m++) { var tt = S.t0 + (S.t1 - S.t0) * m / total; out.push({ q: deBoor(S, Math.min(tt, S.t1 - 1e-9 * (m === total ? 0 : 1))), seg: 0, t: tt }); }
    out[out.length - 1].q = deBoor(S, S.t1);
    return out;
  }
  function sample(cv) { return sampleT(cv).map(function (s) { return s.q; }); }
  // The stroke's points from its curve.
  function apply(it) {
    var pr = it.cv.pr == null ? 0.5 : it.cv.pr, q3 = it.cv.q3;
    var pts = sample(it.cv);
    if (pts.length === 1) pts.push([pts[0][0] + 0.4, pts[0][1] + 0.4]);
    it.p = pts.map(function (q) { var o = [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100, pr]; if (q3 != null) o.push(q3); return o; });
    return it;
  }

  // ---- Fitting a curve to drawn points (a pen line → a curve, Trace, and the pieces left by slicing) ----
  function segDist(p, a, b) {
    var L = (b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]), t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L)) : 0;
    return Math.hypot(a[0] + t * (b[0] - a[0]) - p[0], a[1] + t * (b[1] - a[1]) - p[1]);
  }
  function rdp(pts, eps) {
    if (pts.length < 3) return pts.slice();
    var keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    var st = [[0, pts.length - 1]];
    while (st.length) {
      var s = st.pop(), a = s[0], b = s[1], best = -1, bi = -1;
      for (var i = a + 1; i < b; i++) { var d = segDist(pts[i], pts[a], pts[b]); if (d > best) { best = d; bi = i; } }
      if (best > eps) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
    }
    return pts.filter(function (q, i) { return keep[i]; });
  }
  function clean(pts) {
    var out = [];
    pts.forEach(function (q) { var l = out[out.length - 1]; if (!l || hyp(l, q) > 0.3) out.push([q[0], q[1]]); });
    return out;
  }
  function crToBezier(c, cl) { // anchors → Bézier with smooth handles (Catmull–Rom tangents)
    var n = c.length, A = cl ? c.concat([c[0]]) : c, out = [A[0].slice(0, 2)];
    var at = function (i) { if (cl) return c[(i % n + n) % n]; return c[Math.max(0, Math.min(n - 1, i))]; };
    for (var i = 0; i + 1 < A.length; i++) {
      var p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      out.push([p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6], p2.slice(0, 2));
    }
    return out;
  }
  function solve(A, B) { // Gaussian elimination, A n×n, B n×2
    var n = A.length;
    for (var i = 0; i < n; i++) {
      var mx = i; for (var r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[mx][i])) mx = r;
      var t = A[i]; A[i] = A[mx]; A[mx] = t; var tb = B[i]; B[i] = B[mx]; B[mx] = tb;
      var piv = A[i][i]; if (Math.abs(piv) < 1e-12) return null;
      for (var r2 = i + 1; r2 < n; r2++) {
        var f = A[r2][i] / piv; if (!f) continue;
        for (var c2 = i; c2 < n; c2++) A[r2][c2] -= f * A[i][c2];
        B[r2] = [B[r2][0] - f * B[i][0], B[r2][1] - f * B[i][1]];
      }
    }
    var X = new Array(n);
    for (var i2 = n - 1; i2 >= 0; i2--) {
      var sx = B[i2][0], sy = B[i2][1];
      for (var c3 = i2 + 1; c3 < n; c3++) { sx -= A[i2][c3] * X[c3][0]; sy -= A[i2][c3] * X[c3][1]; }
      X[i2] = [sx / A[i2][i2], sy / A[i2][i2]];
    }
    return X;
  }
  function evenly(Q, m) { // m points spaced evenly along the drawn line
    var at = [0]; for (var i = 1; i < Q.length; i++) at.push(at[i - 1] + hyp(Q[i - 1], Q[i]));
    var L = at[at.length - 1], out = [], j = 1;
    for (var k = 0; k < m; k++) {
      var d = L * k / (m - 1); while (j < Q.length - 1 && at[j] < d) j++;
      var sl = at[j] - at[j - 1]; out.push(lerp(Q[j - 1], Q[j], sl ? (d - at[j - 1]) / sl : 0));
    }
    return out;
  }
  function lsqSpline(Q, n) { // clamped cubic B-spline with n points through Q's ends, as close as can be to the rest
    // (#252) drawn points bunch up and leave gaps: a curve point with none near it flew far off, so fit evenly spaced ones
    Q = evenly(Q, Math.max(Q.length, n * 6));
    var p = degOf(n), kn = uniformKnots(n, p), m = Q.length, u = [0], L = 0;
    for (var i = 1; i < m; i++) { L += hyp(Q[i - 1], Q[i]); u.push(L); }
    u = u.map(function (v) { return L ? v / L : 0; });
    var P = new Array(n); P[0] = Q[0].slice(0, 2); P[n - 1] = Q[m - 1].slice(0, 2);
    if (n > 2) {
      var k = n - 2, A = [], B = [];
      for (var a = 0; a < k; a++) { A.push(new Array(k).fill(0)); B.push([0, 0]); }
      for (var j = 1; j < m - 1; j++) {
        var N = basis(kn, p, n, u[j]), rx = Q[j][0] - N[0] * P[0][0] - N[n - 1] * P[n - 1][0], ry = Q[j][1] - N[0] * P[0][1] - N[n - 1] * P[n - 1][1];
        for (var r = 1; r < n - 1; r++) { if (!N[r]) continue; B[r - 1][0] += N[r] * rx; B[r - 1][1] += N[r] * ry; for (var c = 1; c < n - 1; c++) A[r - 1][c - 1] += N[r] * N[c]; }
      }
      for (var d = 0; d < k; d++) A[d][d] += 1e-6;
      var X = solve(A, B); if (!X) return null;
      for (var x = 0; x < k; x++) P[x + 1] = X[x];
    }
    return { c: P, kn: kn };
  }
  function maxErr(cv, Q) {
    var S = sample(cv), worst = 0, step = Math.max(1, Math.floor(Q.length / 60));
    for (var i = 0; i < Q.length; i += step) { var b = Infinity; for (var j = 1; j < S.length; j++) b = Math.min(b, segDist(Q[i], S[j - 1], S[j])); worst = Math.max(worst, b); }
    return worst;
  }
  // pts: the drawn points; tol: how close (page units) the curve should stay to them.
  function fit(pts, kind, tol, closed) {
    tol = tol || 1.5;
    var Q = clean(pts);
    if (Q.length < 2) Q = [pts[0].slice(0, 2), [pts[0][0] + 0.5, pts[0][1] + 0.5]];
    var cl = !!closed && Q.length > 6;
    if (cl && hyp(Q[0], Q[Q.length - 1]) < tol * 3) Q.pop();
    var cv = { k: kind };
    if (kind === 'line') cv.c = rdp(Q, tol * 2.5);
    else if (kind === 'catmull') cv.c = rdp(Q, tol * 1.4);
    else if (kind === 'bezier') { var an = rdp(Q, tol * 1.6); cv.c = an.length < 2 ? an : crToBezier(an, cl); }
    else {
      var target = Q.slice(); if (cl) target.push(Q[0]);
      var n = Math.max(4, Math.min(60, rdp(target, tol * 1.4).length + 1)), best = null;
      for (var tries = 0; tries < 5; tries++) {
        var f = lsqSpline(target, Math.min(n, target.length)); if (!f) break;
        best = f;
        if (maxErr({ k: 'bspline', c: f.c }, target) <= tol * 2 || n >= 60 || n >= target.length) break;
        n = Math.min(60, Math.round(n * 1.4) + 1);
      }
      if (!best) { cv.k = 'catmull'; cv.c = rdp(Q, tol * 1.4); }
      else { cv.c = best.c; if (kind !== 'bspline') cv.w = cv.c.map(function () { return 1; }); if (kind === 'tspline') cv.kn = best.kn; if (cl && kind !== 'tspline') { cv.c.pop(); /* the end repeats the start */ } }
      if (cl && kind === 'tspline') cl = false; // a T-spline stays open; its two ends meet
    }
    if (cl && kind !== 'tspline') cv.cl = 1;
    cv.c = cv.c.map(function (q) { return [Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]; });
    if (cv.w && cv.w.length !== cv.c.length) cv.w = cv.c.map(function () { return 1; });
    return cv;
  }
  // The same shape as another kind (the user can flip a curve between kinds).
  function convert(cv, kind, tol) {
    if (cv.k === kind) return clone(cv);
    var out = fit(sample(cv), kind, tol || 1, !!cv.cl);
    ['pr', 'q3'].forEach(function (f) { if (cv[f] != null) out[f] = cv[f]; });
    return out;
  }

  // ---- Editing ----
  function isAnchor(cv, i) { return cv.k !== 'bezier' || i % 3 === 0; }
  function nearest(cv, x, y, R) { // the control point within R of (x, y), anchors first
    var best = -1, bd = R;
    cv.c.forEach(function (q, i) { var d = Math.hypot(q[0] - x, q[1] - y) - (isAnchor(cv, i) ? 2 : 0); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  // Move control point i by (dx, dy). A Bézier anchor takes its handles with it; a handle keeps the other one in line.
  function movePt(cv, i, dx, dy, free) {
    var c = cv.c; if (!c[i]) return;
    c[i] = [c[i][0] + dx, c[i][1] + dy];
    if (cv.k !== 'bezier') return;
    var n = c.length;
    if (i % 3 === 0) {
      [i - 1, i + 1].forEach(function (h) { if (h >= 0 && h < n) c[h] = [c[h][0] + dx, c[h][1] + dy]; });
      if (cv.cl && (i === 0 || i === n - 1)) { var o = i === 0 ? n - 1 : 0, oh = i === 0 ? n - 2 : 1; c[o] = [c[o][0] + dx, c[o][1] + dy]; if (c[oh]) c[oh] = [c[oh][0] + dx, c[oh][1] + dy]; }
    } else if (!free) {
      var a = i % 3 === 1 ? i - 1 : i + 1, other = i % 3 === 1 ? i - 2 : i + 2;
      if (cv.cl && other < 0) other = n - 2; if (cv.cl && other >= n) other = 1;
      if (other >= 0 && other < n && c[a]) {
        var vx = c[i][0] - c[a][0], vy = c[i][1] - c[a][1], L = Math.hypot(vx, vy), oL = Math.hypot(c[other][0] - c[a][0], c[other][1] - c[a][1]);
        if (L > 1e-6) c[other] = [c[a][0] - vx / L * oL, c[a][1] - vy / L * oL];
      }
    }
  }
  // Where along the curve is nearest (x, y): {seg, t, q, d}
  function closestOn(cv, x, y) {
    var S = sampleT(cv), best = null;
    for (var i = 1; i < S.length; i++) {
      var a = S[i - 1].q, b = S[i].q, L = (b[0] - a[0]) * (b[0] - a[0]) + (b[1] - a[1]) * (b[1] - a[1]);
      var t = L ? Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / L)) : 0;
      var q = lerp(a, b, t), d = Math.hypot(q[0] - x, q[1] - y);
      if (!best || d < best.d) {
        var ta = S[i].seg === S[i - 1].seg ? S[i - 1].t : 0;
        best = { d: d, q: q, seg: S[i].seg, t: ta + (S[i].t - ta) * t, idx: i };
      }
    }
    return best;
  }
  function knotInsert(cv, t) { // Boehm's insertion: one more point, same shape
    var S = splineSetup(cv), p = S.p, kn = S.kn.slice(), P = cv.c, n = P.length, W = cv.w && cv.w.length === n ? cv.w : P.map(function () { return 1; });
    var k = findSpan(kn, p, n, t), NP = [], NW = [];
    for (var i = 0; i <= n; i++) {
      if (i <= k - p) { NP.push(P[i]); NW.push(W[i]); }
      else if (i > k) { NP.push(P[i - 1]); NW.push(W[i - 1]); }
      else {
        var a = (t - kn[i]) / ((kn[i + p] - kn[i]) || 1);
        var w = (1 - a) * W[i - 1] + a * W[i];
        NP.push([((1 - a) * P[i - 1][0] * W[i - 1] + a * P[i][0] * W[i]) / w, ((1 - a) * P[i - 1][1] * W[i - 1] + a * P[i][1] * W[i]) / w]); NW.push(w);
      }
    }
    kn.splice(k + 1, 0, t);
    cv.c = NP; cv.w = NW; cv.kn = kn;
  }
  // Add a point where (x, y) touches the curve. Returns the new point's index.
  function insertAt(cv, x, y) {
    var c = cv.c, n = c.length, h = closestOn(cv, x, y); if (!h) return -1;
    if (cv.k === 'line' || cv.k === 'catmull') { var at = h.seg + 1; c.splice(at, 0, cv.k === 'line' ? h.q : [x, y]); return at; }
    if (cv.k === 'bezier') { // de Casteljau split: same shape, one more anchor
      var b = h.seg * 3; if (b + 3 >= n) return -1;
      var t = h.t, P0 = c[b], P1 = c[b + 1], P2 = c[b + 2], P3 = c[b + 3];
      var a1 = lerp(P0, P1, t), a2 = lerp(P1, P2, t), a3 = lerp(P2, P3, t), b1 = lerp(a1, a2, t), b2 = lerp(a2, a3, t), m = lerp(b1, b2, t);
      c.splice(b + 1, 2, a1, b1, m, b2, a3);
      return b + 3;
    }
    if (cv.cl) { // a closed spline: put a point between the two control points nearest
      var bi = 0, bd = Infinity;
      for (var i = 0; i < n; i++) { var d = segDist([x, y], c[i], c[(i + 1) % n]); if (d < bd) { bd = d; bi = i; } }
      c.splice(bi + 1, 0, [x, y]); if (cv.w) cv.w.splice(bi + 1, 0, 1); return bi + 1;
    }
    var before = cv.c.map(function (q) { return q.slice(); }), hadKn = !!cv.kn, hadW = !!cv.w;
    knotInsert(cv, Math.max(1e-6, Math.min(1 - 1e-6, h.t)));
    // B-spline and NURBS go back to even knots (the shape shifts a little: the new point is a new handle on it);
    // a T-spline, or a curve with knots of its own (a broken-off part), keeps its knots: same shape, finer control.
    if (cv.k !== 'tspline' && !hadKn) { delete cv.kn; if (!hadW && cv.k === 'bspline') delete cv.w; }
    var bestI = 1, bD = Infinity; cv.c.forEach(function (q, i) { var d = Math.hypot(q[0] - h.q[0], q[1] - h.q[1]); if (d < bD) { bD = d; bestI = i; } });
    return before.length === cv.c.length ? -1 : bestI;
  }
  function removePt(cv, i) {
    var c = cv.c;
    if (cv.k === 'bezier') {
      if (c.length <= 4 || i % 3 !== 0) return false;
      if (i === 0) c.splice(0, 3); else if (i === c.length - 1) c.splice(c.length - 3, 3); else c.splice(i - 1, 3);
      return true;
    }
    if (c.length <= 2) return false;
    c.splice(i, 1); if (cv.w) cv.w.splice(i, 1);
    if (cv.kn) { var pd = degOf(c.length + 1), at = Math.max(pd + 1, Math.min(cv.kn.length - pd - 2, i + 1)); cv.kn.splice(at, 1); if (cv.kn.length !== c.length + degOf(c.length) + 1) delete cv.kn; }
    if (cv.cl && c.length < 3) delete cv.cl;
    return true;
  }
  // Add a point at the end (while placing points).
  function addPt(cv, q) {
    var c = cv.c;
    if (cv.k === 'bezier') {
      if (!c.length) { c.push(q); return 0; }
      var a = c[c.length - 1], prev = c.length >= 4 ? c[c.length - 4] : null, out = cv._out;
      var h1 = out || (prev ? [a[0] + (q[0] - prev[0]) / 6, a[1] + (q[1] - prev[1]) / 6] : lerp(a, q, 1 / 3));
      if (prev && !out && c.length >= 2) c[c.length - 2] = [a[0] - (q[0] - prev[0]) / 6, a[1] - (q[1] - prev[1]) / 6];
      delete cv._out;
      c.push(h1, lerp(a, q, 2 / 3).map(function (v, k) { return v + (q[k] - a[k]) * 0; }), q);
      c[c.length - 2] = [q[0] - (q[0] - a[0]) / 3, q[1] - (q[1] - a[1]) / 3];
      return c.length - 1;
    }
    c.push(q); if (cv.w) cv.w.push(1); delete cv.kn;
    return c.length - 1;
  }
  // Break at control point i (or where the curve was tapped): two open curves. Returns [cvA, cvB] or null.
  function breakAt(cv, i, x, y) {
    var c = cv.c, n = c.length;
    if (cv.cl) { // a loop breaks open at that point
      var o = clone(cv); delete o.cl;
      if (cv.k === 'bezier') { var j = i - i % 3; o.c = c.slice(j, n - 1).concat(c.slice(0, j + 1)); return [o]; }
      if (spline(cv.k)) { var S = sample(cv), h = closestOn(cv, x != null ? x : c[i][0], y != null ? y : c[i][1]); var Sr = S.slice(h.idx).concat(S.slice(1, h.idx)); return [fitLike(cv, Sr)]; }
      o.c = c.slice(i).concat(c.slice(0, i + 1)); if (o.w) o.w = cv.w.slice(i).concat(cv.w.slice(0, i + 1)); return [o];
    }
    if (cv.k === 'line' || cv.k === 'catmull') {
      if (i <= 0 || i >= n - 1) return null;
      var A = clone(cv), B = clone(cv); A.c = c.slice(0, i + 1); B.c = c.slice(i); return [A, B];
    }
    if (cv.k === 'bezier') {
      var a2 = i - i % 3; if (i % 3 === 2) a2 += 3; if (a2 <= 0 || a2 >= n - 1) return null;
      var A2 = clone(cv), B2 = clone(cv); A2.c = c.slice(0, a2 + 1); B2.c = c.slice(a2); return [A2, B2];
    }
    // splines: split exactly where the curve is nearest that point, by inserting the knot there until the curve
    // passes through it (same shape, two curves, no refitting)
    var S2 = sampleT(cv), h2 = closestOn(cv, x != null ? x : c[i][0], y != null ? y : c[i][1]);
    if (!h2 || h2.idx < 3 || h2.idx > S2.length - 3) return null;
    return splitSpline(cv, h2.t);
  }
  function splitSpline(cv, t) {
    var W = clone(cv), S = splineSetup(W), p = S.p;
    if (!W.kn || W.kn.length !== W.c.length + p + 1) W.kn = S.kn.slice();
    if (!W.w) W.w = W.c.map(function () { return 1; });
    var mult = function () { return W.kn.filter(function (v) { return Math.abs(v - t) < 1e-9; }).length; };
    for (var g = 0; g < p + 2 && mult() < p; g++) knotInsert(W, t);
    var kn = W.kn, s = -1;
    for (var j = 0; j < kn.length; j++) if (Math.abs(kn[j] - t) < 1e-9) { s = j; break; }
    if (s < 0) return null;
    var norm = function (k) { var a = k[0], b = k[k.length - 1]; return k.map(function (v) { return (v - a) / ((b - a) || 1); }); };
    var A = clone(cv), B = clone(cv);
    A.c = W.c.slice(0, s); A.kn = norm(kn.slice(0, s + p).concat([t])); A.w = W.w.slice(0, s);
    B.c = W.c.slice(s - 1); B.kn = norm([t].concat(kn.slice(s))); B.w = W.w.slice(s - 1);
    [A, B].forEach(function (o) { if (cv.k === 'bspline' && o.w.every(function (v) { return Math.abs(v - 1) < 1e-9; })) delete o.w; });
    if (A.c.length < 2 || B.c.length < 2) return null;
    return [A, B];
  }
  function fitLike(cv, pts) { var f = fit(pts, cv.k, 0.8, false); ['pr', 'q3'].forEach(function (k) { if (cv[k] != null) f[k] = cv[k]; }); return f; }
  function ends(cv) { var c = cv.c; return [c[0], c[c.length - 1]]; }
  // Join b onto a at the ends picked: one curve of a's kind.
  // endA / endB: which end of each (0 = its first point, 1 = its last), as the user picked them.
  function join(a, b, endA, endB) {
    // (3.64) Curves of two kinds (a line and a curve) used to turn the second into the first's kind, so a line joined to a
    // curve made a polyline. Now they join as a vector path: each keeps its own shape.
    if (a.k !== b.k || a.pa || b.pa) { var PA = nodesOf(toPath(a)), PB = nodesOf(toPath(b)); return pathCv(joinPaths(PA.n, endA ? 1 : 0, PB.n, endB ? 1 : 0), false, a); }
    var ea = ends(a), eb = ends(b), best = { o: [endA ? 1 : 0, endB ? 1 : 0] };
    best.d = hyp(ea[best.o[0]], eb[best.o[1]]);
    var A = clone(a), B = b.k === a.k ? clone(b) : convert(b, a.k, 0.8);
    var rev = function (cv) { cv.c.reverse(); if (cv.w) cv.w.reverse(); if (cv.kn) { var t1 = cv.kn[cv.kn.length - 1]; cv.kn = cv.kn.map(function (v) { return t1 - v; }).reverse(); } };
    if (best.o[0] === 0) rev(A);
    if (best.o[1] === 1) rev(B);
    var gap = best.d, aEnd = A.c[A.c.length - 1], bStart = B.c[0];
    if (A.k === 'line' || A.k === 'catmull') { A.c = A.c.concat(gap < 1 ? B.c.slice(1) : B.c); if (A.w) A.w = A.w.concat(B.w ? (gap < 1 ? B.w.slice(1) : B.w) : []); return A; }
    if (A.k === 'bezier') {
      var bridge = gap < 1 ? [] : [lerp(aEnd, bStart, 1 / 3), lerp(aEnd, bStart, 2 / 3), bStart];
      A.c = A.c.concat(bridge, B.c.slice(1)); return A;
    }
    // splines: one smooth fit through both
    var pts = sample(A).concat(sample(B)); return fitLike(A, pts);
  }
  // (3.44, #178) A T-spline stays open, so closing it brings its end back round to its start. Before, only the start
  // point was added after the last one: the long gap between them had no points in it, the fit was free to do as
  // it liked there and threw a spike (and a far-off control point). Now the gap is filled with a smooth bridge
  // that leaves the end and arrives at the start along the curve's own direction, and the fit follows that.
  function closeT(o) {
    var S = sample(o), m = S.length; if (m < 3) return null;
    var a = S[m - 1], s = S[0], L = hyp(a, s);
    if (L < 1) return fitLike(o, S);
    var k = Math.max(1, Math.min(8, Math.floor(m / 10)));
    var unit = function (p, q) { var d = hyp(p, q) || 1; return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
    var tA = unit(S[m - 1 - k], a), tS = unit(s, S[k]), h = L / 3;
    var b1 = [a[0] + tA[0] * h, a[1] + tA[1] * h], b2 = [s[0] - tS[0] * h, s[1] - tS[1] * h];
    var steps = Math.max(4, Math.min(200, Math.ceil(L / 2.5))), bridge = [];
    for (var i = 1; i <= steps; i++) bridge.push(bez(a, b1, b2, s, i / steps));
    return fitLike(o, S.concat(bridge));
  }
  function close(cv) {
    var o = clone(cv), c = o.c;
    if (c.length < 3 || o.k === 'tspline') { if (o.k === 'tspline') return closeT(o); return null; }
    if (o.k === 'bezier') { if (c.length < 4) return null; var a = c[c.length - 1], s = c[0]; o.c = c.concat([lerp(a, s, 1 / 3), lerp(a, s, 2 / 3), s.slice()]); o.cl = 1; return o; }
    if (hyp(c[0], c[c.length - 1]) < 2) { c.pop(); if (o.w) o.w.pop(); }
    o.cl = 1; delete o.kn; return o;
  }
  // ---- Vector paths (3.64): the Vector tool's object ----
  // A path is saved as a Bézier curve (k 'bezier': anchor, handle, handle, anchor…; closed: the first anchor again at
  // the end) with pa: 1 and nt: one letter per node, 'c' sharp (handles free), 's' smooth (handles in line),
  // 'y' symmetric (in line and as long). A straight segment is one whose two handles sit on their nodes. Versions
  // before 3.64 read it as a Bézier curve of the same shape and drop pa and nt when they save it again; the types
  // are then worked out from the handles (inferType).
  // While editing, a path is a list of nodes { a: anchor, i: handle in, o: handle out, t: type } and a closed flag.
  function P2(q) { return [q[0], q[1]]; }
  function near(a, b, e) { return hyp(a, b) < (e == null ? 0.01 : e); }
  function inferType(n) {
    var li = hyp(n.a, n.i), lo = hyp(n.a, n.o);
    if (li < 0.05 || lo < 0.05) return 'c';
    var ux = (n.o[0] - n.a[0]) / lo, uy = (n.o[1] - n.a[1]) / lo, vx = (n.a[0] - n.i[0]) / li, vy = (n.a[1] - n.i[1]) / li;
    if (ux * vx + uy * vy < 0.9994) return 'c'; // more than about 2° off a line
    return Math.abs(li - lo) < Math.max(0.3, 0.02 * Math.max(li, lo)) ? 'y' : 's';
  }
  function nodesOf(cv) { // { n: nodes, cl } from a path or a Bézier curve
    var c = cv.c.slice(), cl = !!cv.cl;
    if (c.length > 1 && (c.length - 1) % 3) c = c.slice(0, c.length - (c.length - 1) % 3); // a curve still being placed
    var A = [];
    for (var j = 0; j * 3 < c.length; j++) A.push(j);
    if (cl && A.length > 1 && near(c[0], c[c.length - 1], 0.05)) A.pop();
    var n = A.length, last = c.length - 1, out = [];
    for (var k = 0; k < n; k++) {
      var ai = 3 * k, a = P2(c[ai]);
      var o = ai + 1 <= last ? P2(c[ai + 1]) : a.slice();
      var ii = k > 0 ? P2(c[ai - 1]) : (cl && last >= 2 ? P2(c[last - 1]) : a.slice());
      if (!cl && k === n - 1) o = a.slice();
      out.push({ a: a, i: ii, o: o, t: 'c' });
    }
    var nt = typeof cv.nt === 'string' && cv.nt.length === n ? cv.nt : '';
    out.forEach(function (nd, k) { nd.t = nt && 'csy'.indexOf(nt[k]) > -1 ? nt[k] : inferType(nd); });
    return { n: out, cl: cl && n > 1 };
  }
  function pathCv(N, cl, from) { // nodes → the saved form
    var r = function (q) { return [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100]; };
    var c = [r(N[0].a)];
    for (var k = 1; k < N.length; k++) c.push(r(N[k - 1].o), r(N[k].i), r(N[k].a));
    if (cl && N.length > 1) c.push(r(N[N.length - 1].o), r(N[0].i), r(N[0].a));
    var cv = { k: 'bezier', c: c, pa: 1, nt: N.map(function (nd) { return nd.t; }).join('') };
    if (cl && N.length > 1) cv.cl = 1;
    if (from) ['pr', 'q3'].forEach(function (f) { if (from[f] != null) cv[f] = from[f]; });
    return cv;
  }
  function toPath(cv, tol) { // any curve → a path of the same shape (exact for Line, Catmull-Rom's own Bézier form and Bézier)
    if (cv.pa) return clone(cv);
    var b;
    if (cv.k === 'bezier') b = cv;
    else if (cv.k === 'line') {
      var N = cv.c.map(function (q) { var a = P2(q); return { a: a, i: a.slice(), o: a.slice(), t: 'c' }; });
      var cl = !!cv.cl && N.length > 2;
      if (cl && near(N[0].a, N[N.length - 1].a, 0.5)) N.pop();
      return pathCv(N, cl, cv);
    } else if (cv.k === 'catmull') { var cc = !!cv.cl && cv.c.length >= 3; b = { k: 'bezier', c: crToBezier(cv.c, cc), cl: cc ? 1 : 0 }; }
    else b = convert(cv, 'bezier', tol || 0.5);
    var s = nodesOf(b), out = pathCv(s.n, s.cl, cv);
    return out;
  }
  function unit(a, b) { var d = hyp(a, b); return d < 1e-9 ? null : [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; }
  // After the handle `side` ('i' or 'o') of node nd moved: the other one follows the node's type.
  function keepType(nd, side) {
    if (nd.t === 'c') return;
    var mv = side === 'i' ? nd.i : nd.o, ot = side === 'i' ? 'o' : 'i', u = unit(mv, nd.a); if (!u) return;
    var L = nd.t === 'y' ? hyp(nd.a, mv) : hyp(nd.a, nd[ot]);
    if (nd.t === 's' && L < 0.05) return; // a smooth node with one handle on it: nothing to line up
    nd[ot] = [nd.a[0] + u[0] * L, nd.a[1] + u[1] * L];
  }
  function nb(N, cl, k, d) { var j = k + d; if (cl) return N[(j + N.length) % N.length]; return N[j] || null; }
  function setType(N, cl, k, t) { // make node k sharp, smooth or symmetric
    var nd = N[k]; nd.t = t; if (t === 'c') return;
    var li = hyp(nd.a, nd.i), lo = hyp(nd.a, nd.o), P = nb(N, cl, k, -1), Q = nb(N, cl, k, 1);
    var dir = null;
    if (li > 0.05 && lo > 0.05) { var u1 = unit(nd.i, nd.a), u2 = unit(nd.a, nd.o); dir = unit([0, 0], [u1[0] + u2[0], u1[1] + u2[1]]) || u2; }
    else if (lo > 0.05) dir = unit(nd.a, nd.o); else if (li > 0.05) dir = unit(nd.i, nd.a);
    else if (P && Q) dir = unit(P.a, Q.a); else if (Q) dir = unit(nd.a, Q.a); else if (P) dir = unit(P.a, nd.a);
    if (!dir) return;
    if (li < 0.05) li = P ? hyp(P.a, nd.a) / 3 : lo; if (lo < 0.05) lo = Q ? hyp(nd.a, Q.a) / 3 : li;
    if (!P && !cl) li = t === 'y' ? lo : li; if (!Q && !cl) lo = t === 'y' ? li : lo;
    if (t === 'y') li = lo = (li + lo) / 2;
    nd.i = [nd.a[0] - dir[0] * li, nd.a[1] - dir[1] * li]; nd.o = [nd.a[0] + dir[0] * lo, nd.a[1] + dir[1] * lo];
  }
  function segCount(N, cl) { return cl ? N.length : N.length - 1; }
  function segPts(N, s) { var a = N[s], b = N[(s + 1) % N.length]; return [a.a, a.o, b.i, b.a]; }
  function isStraight(N, s) { var q = segPts(N, s); return near(q[0], q[1], 0.05) && near(q[2], q[3], 0.05); }
  function closestSeg(N, cl, x, y) { // {s, t, d, q}: the nearest place on the path
    var best = { d: Infinity };
    for (var s = 0; s < segCount(N, cl); s++) {
      var q = segPts(N, s), L = hyp(q[0], q[1]) + hyp(q[1], q[2]) + hyp(q[2], q[3]), m = Math.max(8, Math.min(200, Math.ceil(L / 2)));
      for (var j = 0; j <= m; j++) { var t = j / m, b = bez(q[0], q[1], q[2], q[3], t), d = Math.hypot(b[0] - x, b[1] - y); if (d < best.d) best = { s: s, t: t, d: d, q: b }; }
    }
    return best;
  }
  function splitSeg(N, cl, s, t) { // a node at t on segment s, the shape unchanged; returns the new node's index
    var q = segPts(N, s), straight = isStraight(N, s);
    var a = lerp(q[0], q[1], t), b = lerp(q[1], q[2], t), c = lerp(q[2], q[3], t), d = lerp(a, b, t), e = lerp(b, c, t), f = lerp(d, e, t);
    var A = N[s], B = N[(s + 1) % N.length];
    var nd = straight ? { a: f, i: f.slice(), o: f.slice(), t: 'c' } : { a: f, i: d, o: e, t: 's' };
    if (!straight) { A.o = a; B.i = c; }
    N.splice(s + 1, 0, nd);
    return s + 1;
  }
  // Drag a segment by the point at t: its two handles move so the curve follows the finger there (Inkscape's weights).
  function bend(N, cl, s, t, dx, dy) {
    t = Math.max(0.02, Math.min(0.98, t));
    var w = t <= 1 / 6 ? 0 : t <= 0.5 ? Math.pow((6 * t - 1) / 2, 3) / 2 : t <= 5 / 6 ? (1 - Math.pow((6 * (1 - t) - 1) / 2, 3)) / 2 + 0.5 : 1;
    var k0 = (1 - w) / (3 * t * (1 - t) * (1 - t)), k1 = w / (3 * t * t * (1 - t));
    var A = N[s], B = N[(s + 1) % N.length];
    A.o = [A.o[0] + dx * k0, A.o[1] + dy * k0]; B.i = [B.i[0] + dx * k1, B.i[1] + dy * k1];
    keepType(A, 'o'); keepType(B, 'i');
  }
  function moveNodes(N, ks, dx, dy) { ks.forEach(function (k) { var nd = N[k]; ['a', 'i', 'o'].forEach(function (f) { nd[f] = [nd[f][0] + dx, nd[f][1] + dy]; }); }); }
  function moveHandle(N, k, side, x, y) { var nd = N[k]; nd[side] = [x, y]; keepType(nd, side); }
  function revNodes(N) { return N.slice().reverse().map(function (nd) { return { a: nd.a, i: nd.o, o: nd.i, t: nd.t }; }); }
  function copyNodes(N) { return N.map(function (nd) { return { a: nd.a.slice(), i: nd.i.slice(), o: nd.o.slice(), t: nd.t }; }); }
  function delNodes(N, cl, ks) { // returns the nodes left (fewer than 2: nothing left)
    var gone = {}; ks.forEach(function (k) { gone[k] = 1; });
    var out = N.filter(function (nd, k) { return !gone[k]; });
    if (out.length < 2) return null;
    if (!cl) { out[0].i = out[0].a.slice(); out[out.length - 1].o = out[out.length - 1].a.slice(); }
    return out;
  }
  // Break at node k: a closed path opens there; an open one becomes two. Returns a list of { n, cl } or null.
  function breakNode(N, cl, k) {
    if (cl) {
      var R = N.slice(k).concat(N.slice(0, k)), S = copyNodes(R), last = { a: S[0].a.slice(), i: S[0].i.slice(), o: S[0].a.slice(), t: 'c' };
      S[0].i = S[0].a.slice(); S[0].t = 'c'; S.push(last);
      return [{ n: S, cl: false }];
    }
    if (k <= 0 || k >= N.length - 1) return null;
    var A = copyNodes(N.slice(0, k + 1)), B = copyNodes(N.slice(k));
    A[A.length - 1].o = A[A.length - 1].a.slice(); A[A.length - 1].t = 'c';
    B[0].i = B[0].a.slice(); B[0].t = 'c';
    return [{ n: A, cl: false }, { n: B, cl: false }];
  }
  // Join path B onto path A at the ends picked (0: first node, 1: last). Ends that touch become one sharp node;
  // otherwise a straight segment runs between them.
  function joinPaths(A, ea, B, eb) {
    var a = ea ? copyNodes(A) : revNodes(copyNodes(A)), b = eb ? revNodes(copyNodes(B)) : copyNodes(B);
    var x = a[a.length - 1], y = b[0];
    if (near(x.a, y.a, 0.6)) { x.o = [y.o[0] + x.a[0] - y.a[0], y.o[1] + x.a[1] - y.a[1]]; x.t = 'c'; return a.concat(b.slice(1)); }
    x.o = x.a.slice(); y.i = y.a.slice(); if (x.t !== 'c') x.t = 'c'; if (y.t !== 'c') y.t = 'c';
    return a.concat(b);
  }
  function closeNodes(N) { // an open path's two ends joined
    var out = copyNodes(N), f = out[0], l = out[out.length - 1];
    if (out.length > 2 && near(f.a, l.a, 0.6)) { f.i = [l.i[0] + f.a[0] - l.a[0], l.i[1] + f.a[1] - l.a[1]]; f.t = 'c'; out.pop(); }
    else { // (3.83.3, A10) the last node keeps the handle pulled out of it (it was dropped: a ring always got a corner); a smooth end with none gets its in handle mirrored
      if (hyp(l.a, l.o) < 0.05) l.o = l.t !== 'c' && hyp(l.a, l.i) >= 0.05 ? [2 * l.a[0] - l.i[0], 2 * l.a[1] - l.i[1]] : l.a.slice();
      f.i = f.t === 'c' ? f.a.slice() : [2 * f.a[0] - f.o[0], 2 * f.a[1] - f.o[1]]; if (hyp(f.a, f.o) < 0.05) f.i = f.a.slice();
    }
    return out.length < 2 ? null : out;
  }
  function straighten(N, cl, ks) { // segments touching the picked nodes become straight
    var on = {}; ks.forEach(function (k) { on[k] = 1; });
    for (var s = 0; s < segCount(N, cl); s++) {
      var e = (s + 1) % N.length; if (!on[s] && !on[e]) continue;
      N[s].o = N[s].a.slice(); N[e].i = N[e].a.slice(); N[s].t = 'c'; N[e].t = 'c';
    }
  }
  function curveSegs(N, cl, ks) { // straight segments touching the picked nodes get handles (a smooth curve through the nodes)
    var on = {}; ks.forEach(function (k) { on[k] = 1; });
    for (var s = 0; s < segCount(N, cl); s++) {
      var e = (s + 1) % N.length; if ((!on[s] && !on[e]) || !isStraight(N, s)) continue;
      var A = N[s], B = N[e], P = nb(N, cl, s, -1), Q = nb(N, cl, e, 1), L = hyp(A.a, B.a) / 3;
      var ta = unit(P ? P.a : A.a, B.a) || unit(A.a, B.a), tb = unit(A.a, Q ? Q.a : B.a) || unit(A.a, B.a);
      if (!ta || !tb) continue;
      A.o = [A.a[0] + ta[0] * L, A.a[1] + ta[1] * L]; B.i = [B.a[0] - tb[0] * L, B.a[1] - tb[1] * L];
    }
    ks.forEach(function (k) { if (N[k]) setType(N, cl, k, 's'); });
  }
  // ---- (3.68) A closed outline of points (a boolean's result) → path nodes. Corners (a turn over 35°) stay sharp; a run
  // between them that lies within tol of its chord is one straight segment; any other run gets as few cubic pieces as fit
  // within tol (Schneider's fitting: least squares for the handles, Newton steps for the parameters, split where the
  // error is largest, with the curve smooth across the split). A run with no corner at all goes round from point 0.
  function fitRing(R, tol) {
    tol = tol || 0.5;
    var P = [];
    R.forEach(function (q) { if (!P.length || hyp(P[P.length - 1], q) > 1e-6) P.push([q[0], q[1]]); });
    if (P.length > 1 && hyp(P[0], P[P.length - 1]) < 1e-6) P.pop();
    var n = P.length; if (n < 3) return null;
    var corner = [], any = false;
    for (var i = 0; i < n; i++) {
      var u = unit(P[(i - 1 + n) % n], P[i]), v = unit(P[i], P[(i + 1) % n]);
      var c = u && v ? u[0] * v[0] + u[1] * v[1] : 1;
      corner[i] = c < Math.cos(35 * Math.PI / 180); if (corner[i]) any = true;
    }
    var starts = []; for (i = 0; i < n; i++) if (corner[i]) starts.push(i);
    if (!any) starts = [0];
    var N = [];
    starts.forEach(function (s0, si) {
      var e0 = si + 1 < starts.length ? starts[si + 1] : starts[0] + n, run = [];
      for (var j = s0; j <= e0; j++) run.push(P[j % n]);
      var nd0 = { a: P2(run[0]), i: P2(run[0]), o: P2(run[0]), t: any ? 'c' : 's' };
      if (!N.length || !near(N[N.length - 1].a, nd0.a, 1e-6)) N.push(nd0);
      var lead = N[N.length - 1], pieces = [];
      var flat = true, A = run[0], B = run[run.length - 1];
      for (j = 1; j < run.length - 1 && flat; j++) if (segPt(run[j], A, B) > tol) flat = false;
      if (flat && run.length > 1 && hyp(A, B) > 1e-6) pieces.push([A, A, B, B]);
      else {
        var t1, t2;
        if (any) { t1 = unit(run[0], run[1]); t2 = unit(run[run.length - 1], run[run.length - 2]); }
        else { t1 = unit(P[n - 1], P[1]); t2 = t1 && [-t1[0], -t1[1]]; }
        fitCubic(run, t1 || [1, 0], t2 || [-1, 0], tol, pieces);
      }
      pieces.forEach(function (bz, pi) {
        lead.o = P2(bz[1]);
        var last = si === starts.length - 1 && pi === pieces.length - 1;
        if (last) { N[0].i = P2(bz[2]); return; }
        var nd = { a: P2(bz[3]), i: P2(bz[2]), o: P2(bz[3]), t: pi === pieces.length - 1 ? 'c' : 's' };
        N.push(nd); lead = nd;
      });
    });
    if (N.length < 2) return null;
    N.forEach(function (nd) { nd.t = nd.t === 'c' ? 'c' : inferType(nd); });
    return N;
  }
  function segPt(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy; if (L < 1e-12) return hyp(p, a); var t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)); return hyp(p, [a[0] + dx * t, a[1] + dy * t]); }
  function fitCubic(pts, t1, t2, tol, out, depth) {
    var p0 = pts[0], p3 = pts[pts.length - 1], L = hyp(p0, p3);
    if (pts.length === 2 || (depth || 0) > 24) { out.push([p0, [p0[0] + t1[0] * L / 3, p0[1] + t1[1] * L / 3], [p3[0] + t2[0] * L / 3, p3[1] + t2[1] * L / 3], p3]); return; }
    var u = [0]; for (var i = 1; i < pts.length; i++) u.push(u[i - 1] + hyp(pts[i - 1], pts[i]));
    var tot = u[u.length - 1] || 1; u = u.map(function (x) { return x / tot; });
    var bz = genBez(pts, u, t1, t2), e = bzErr(pts, bz, u);
    if (e.d < tol) { out.push(bz); return; }
    if (e.d < tol * 4) for (var it = 0; it < 4; it++) {
      u = u.map(function (t, k) { return newton(bz, pts[k], t); });
      bz = genBez(pts, u, t1, t2); e = bzErr(pts, bz, u);
      if (e.d < tol) { out.push(bz); return; }
    }
    var sp = Math.max(1, Math.min(pts.length - 2, e.i)), tc = unit(pts[sp + 1], pts[sp - 1]) || unit(pts[sp], pts[sp - 1]) || [1, 0];
    fitCubic(pts.slice(0, sp + 1), t1, tc, tol, out, (depth || 0) + 1);
    fitCubic(pts.slice(sp), [-tc[0], -tc[1]], t2, tol, out, (depth || 0) + 1);
  }
  function genBez(pts, u, t1, t2) {
    var p0 = pts[0], p3 = pts[pts.length - 1], c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (var i = 0; i < pts.length; i++) {
      var t = u[i], m = 1 - t, b0 = m * m * m, b1 = 3 * m * m * t, b2 = 3 * m * t * t, b3 = t * t * t;
      var a0 = [t1[0] * b1, t1[1] * b1], a1 = [t2[0] * b2, t2[1] * b2];
      c00 += a0[0] * a0[0] + a0[1] * a0[1]; c01 += a0[0] * a1[0] + a0[1] * a1[1]; c11 += a1[0] * a1[0] + a1[1] * a1[1];
      var tx = pts[i][0] - (p0[0] * (b0 + b1) + p3[0] * (b2 + b3)), ty = pts[i][1] - (p0[1] * (b0 + b1) + p3[1] * (b2 + b3));
      x0 += a0[0] * tx + a0[1] * ty; x1 += a1[0] * tx + a1[1] * ty;
    }
    var det = c00 * c11 - c01 * c01, L = hyp(p0, p3), al = L / 3, ar = L / 3;
    if (Math.abs(det) > 1e-12) { var l = (x0 * c11 - x1 * c01) / det, r = (c00 * x1 - c01 * x0) / det; if (l > 1e-6 * L && r > 1e-6 * L) { al = l; ar = r; } }
    return [p0, [p0[0] + t1[0] * al, p0[1] + t1[1] * al], [p3[0] + t2[0] * ar, p3[1] + t2[1] * ar], p3];
  }
  function bzErr(pts, bz, u) { var d = 0, at = 0; for (var i = 1; i < pts.length - 1; i++) { var e = hyp(bez(bz[0], bz[1], bz[2], bz[3], u[i]), pts[i]); if (e > d) { d = e; at = i; } } return { d: d, i: at }; }
  function newton(bz, p, t) {
    var q = bez(bz[0], bz[1], bz[2], bz[3], t), m = 1 - t, d1 = [], d2 = [];
    for (var k = 0; k < 2; k++) {
      d1[k] = 3 * (m * m * (bz[1][k] - bz[0][k]) + 2 * m * t * (bz[2][k] - bz[1][k]) + t * t * (bz[3][k] - bz[2][k]));
      d2[k] = 6 * (m * (bz[2][k] - 2 * bz[1][k] + bz[0][k]) + t * (bz[3][k] - 2 * bz[2][k] + bz[1][k]));
    }
    var num = (q[0] - p[0]) * d1[0] + (q[1] - p[1]) * d1[1], den = d1[0] * d1[0] + d1[1] * d1[1] + (q[0] - p[0]) * d2[0] + (q[1] - p[1]) * d2[1];
    if (Math.abs(den) < 1e-12) return t;
    return Math.max(0, Math.min(1, t - num / den));
  }
  // ---- (3.83.3, A12) A boolean's result laid back on the curves it came from ----
  // Join, Cut out, Overlap and Exclude cut polygons of the outlines' sample points. Fitting a new curve to the result bent it
  // (two mirror halves came out uneven). Here each stretch of a result ring that runs along a source curve becomes that
  // curve's own piece again, split exactly (de Casteljau); where two curves cross, the corner sits on their true crossing
  // (Newton). Stretches from pen lines and fills are fitted as before. srcs: [{ c: closed or open Bézier form, cl, S: sampleT }].
  function bzSplit(b, t) {
    var p01 = lerp(b[0], b[1], t), p12 = lerp(b[1], b[2], t), p23 = lerp(b[2], b[3], t), a = lerp(p01, p12, t), c = lerp(p12, p23, t), m = lerp(a, c, t);
    return [[b[0], p01, a, m], [m, c, p23, b[3]]];
  }
  function bzPart(b, t0, t1) {
    var r = t1 >= 1 - 1e-12 ? b : bzSplit(b, t1)[0];
    if (t0 > 1e-12) r = bzSplit(r, t0 / t1)[1];
    return r.map(P2);
  }
  function bzDer(b, t) { var u = 1 - t, f = function (k) { return 3 * (u * u * (b[1][k] - b[0][k]) + 2 * u * t * (b[2][k] - b[1][k]) + t * t * (b[3][k] - b[2][k])); }; return [f(0), f(1)]; }
  function fitOpen(R, tol) { // an open run of points → Bézier pieces (corners kept, as fitRing does)
    var P = [], i; R.forEach(function (q) { if (!P.length || hyp(P[P.length - 1], q) > 1e-6) P.push(P2(q)); });
    if (P.length < 2) return [];
    var cuts = [0];
    for (i = 1; i < P.length - 1; i++) { var u = unit(P[i - 1], P[i]), v = unit(P[i], P[i + 1]); if (u && v && u[0] * v[0] + u[1] * v[1] < Math.cos(35 * Math.PI / 180)) cuts.push(i); }
    cuts.push(P.length - 1);
    var out = [];
    for (var k = 0; k + 1 < cuts.length; k++) {
      var run = P.slice(cuts[k], cuts[k + 1] + 1), A = run[0], B = run[run.length - 1], flat = true;
      for (i = 1; i < run.length - 1 && flat; i++) if (segPt(run[i], A, B) > tol) flat = false;
      if (flat) out.push([A, A, B, B]); else fitCubic(run, unit(run[0], run[1]) || [1, 0], unit(run[run.length - 1], run[run.length - 2]) || [-1, 0], tol, out);
    }
    return out;
  }
  function rebuilder(srcs) {
    var G = {}, key = function (q) { return Math.round(q[0] * 1000) + ',' + Math.round(q[1] * 1000); };
    srcs.forEach(function (sr, o) {
      var c = sr.c, S = sr.S;
      sr.ns = Math.floor((c.length - 1) / 3);
      sr.cl = !!sr.cl && sr.ns > 0 && S.length > 2 && near(S[0].q, S[S.length - 1].q, 1e-6);
      sr.U = S.map(function (q) { return q.seg + q.t; }); sr.m = sr.cl ? S.length - 1 : S.length;
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (var j = 0; j < S.length; j++) {
        var q = S[j].q; if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1];
        if (j < sr.m) { var k = key(q); (G[k] || (G[k] = [])).push({ o: o, j: j }); }
      }
      sr.bb = [x0 - 0.01, y0 - 0.01, x1 + 0.01, y1 + 0.01];
    });
    var ok = srcs.every(function (sr) { return sr.ns > 0 && sr.S.length > 1; });
    function bzOf(sr, s) { var c = sr.c, i = 3 * s; return [c[i], c[i + 1], c[i + 2], c[i + 3]]; }
    function at(sr, u) { // { b: the piece, t } for u (whole number: the piece, fraction: where on it)
      if (sr.cl) u = ((u % sr.ns) + sr.ns) % sr.ns; else u = Math.max(0, Math.min(sr.ns, u));
      var s = Math.min(sr.ns - 1, Math.floor(u)); return { b: bzOf(sr, s), t: u - s };
    }
    function ptAt(sr, u) { var a = at(sr, u); return bez(a.b[0], a.b[1], a.b[2], a.b[3], a.t); }
    function uAt(sr, jf) { var j0 = Math.floor(jf), f = jf - j0; if (j0 >= sr.S.length - 1) { j0 = sr.S.length - 2; f = 1; } return sr.U[j0] + (sr.U[j0 + 1] - sr.U[j0]) * f; }
    function tagsOf(q) {
      var hit = (G[key(q)] || []).filter(function (g) { return hyp(srcs[g.o].S[g.j].q, q) < 1e-6; }), seen = {};
      hit.forEach(function (g) { seen[g.o] = 1; });
      srcs.forEach(function (sr, o) { // a crossing: on a chord between two samples (of a source it isn't a sample of)
        if (seen[o]) return;
        var b = sr.bb; if (q[0] < b[0] || q[0] > b[2] || q[1] < b[1] || q[1] > b[3]) return;
        for (var j = 0; j + 1 < sr.S.length; j++) {
          var A = sr.S[j].q, B = sr.S[j + 1].q, dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy; if (L < 1e-14) continue;
          var f = ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / L; if (f < -1e-9 || f > 1 + 1e-9) continue;
          if (Math.abs((q[0] - A[0]) * dy - (q[1] - A[1]) * dx) / Math.sqrt(L) < 1e-5) hit.push({ o: o, j: j + Math.max(0, Math.min(1, f)) });
        }
      });
      return hit;
    }
    function along(sr, ja, jb, pa, pb) { // the way the source runs straight from ja to jb under the edge pa → pb: { dir, span } or null
      var best = null;
      [1, -1].forEach(function (dir) {
        var span = dir > 0 ? jb - ja : ja - jb;
        if (sr.cl) span = ((span % sr.m) + sr.m) % sr.m;
        if (!(span > 1e-9) || (best && span >= best.span)) return;
        for (var j = dir > 0 ? Math.floor(ja) + 1 : Math.ceil(ja) - 1, n = 0; ; j += dir, n++) {
          if ((dir > 0 ? j - ja : ja - j) >= span - 1e-9) break;
          var jj = sr.cl ? ((j % sr.m) + sr.m) % sr.m : j;
          if (jj < 0 || jj >= sr.S.length || n > 200000 || segPt(sr.S[jj].q, pa, pb) > 0.02) return;
        }
        best = { dir: dir, span: span };
      });
      return best;
    }
    function cross(s1, u1, s2, u2) { // where two curves really cross, near u1 and u2
      var a1 = u1, a2 = u2;
      for (var it = 0; it < 12; it++) {
        var p = ptAt(s1, u1), q = ptAt(s2, u2), fx = p[0] - q[0], fy = p[1] - q[1];
        if (Math.abs(fx) + Math.abs(fy) < 1e-9) break;
        var A = at(s1, u1), B = at(s2, u2), a = bzDer(A.b, A.t), b = bzDer(B.b, B.t), det = b[0] * a[1] - a[0] * b[1];
        if (Math.abs(det) < 1e-12) return null;
        var d1 = (fx * b[1] - b[0] * fy) / det, d2 = (a[1] * fx - a[0] * fy) / det;
        u1 += Math.max(-0.25, Math.min(0.25, d1)); u2 += Math.max(-0.25, Math.min(0.25, d2));
      }
      if (hyp(ptAt(s1, u1), ptAt(s2, u2)) > 1e-4 || Math.abs(u1 - a1) > 0.3 || Math.abs(u2 - a2) > 0.3) return null;
      return [u1, u2];
    }
    function runPieces(sr, ua, ub, dir) {
      var out = [], lo = Math.min(ua, ub), hi = Math.max(ua, ub), x = lo;
      while (x < hi - 1e-12) {
        var k = Math.floor(x + 1e-12), nx = Math.min(hi, k + 1), s = sr.cl ? ((k % sr.ns) + sr.ns) % sr.ns : Math.max(0, Math.min(sr.ns - 1, k));
        var t0 = Math.max(0, x - k), t1 = Math.min(1, nx - k);
        if (t1 - t0 > 1e-9) out.push(bzPart(bzOf(sr, s), t0, t1));
        x = nx;
      }
      if (dir < 0) out = out.reverse().map(function (b) { return [b[3], b[2], b[1], b[0]]; });
      return out;
    }
    return function (ring, tol) {
      if (!ok) return null;
      var V = []; (ring || []).forEach(function (q) { if (!V.length || hyp(V[V.length - 1], q) > 1e-9) V.push([+q[0], +q[1]]); });
      if (V.length > 1 && hyp(V[0], V[V.length - 1]) < 1e-9) V.pop();
      var n = V.length; if (n < 3) return null;
      var T = V.map(tagsOf), E = [], any = false;
      for (var i = 0; i < n; i++) { // each edge: a run along a source, a straight line, or raw (a pen line or a fill)
        var a = T[i], b = T[(i + 1) % n], pa = V[i], pb = V[(i + 1) % n], best = null;
        a.forEach(function (ta) { b.forEach(function (tb) {
          if (ta.o !== tb.o) return; var sr = srcs[ta.o], w = along(sr, ta.j, tb.j, pa, pb);
          if (w && (!best || w.span < best.span)) best = { o: ta.o, dir: w.dir, span: w.span, ua: uAt(sr, ta.j), ub: uAt(sr, tb.j) };
        }); });
        if (best) {
          var sr0 = srcs[best.o];
          if (sr0.cl && best.dir > 0 && best.ub <= best.ua) best.ub += sr0.ns;
          if (sr0.cl && best.dir < 0 && best.ub >= best.ua) best.ub -= sr0.ns;
          best.k = 'run'; any = true; E.push(best);
        } else E.push({ k: a.length && b.length ? 'line' : 'raw', pts: [] });
        E[E.length - 1].v0 = i;
      }
      if (!any) return null;
      var same = function (x, y) { // y carries x on: the same source, way and place
        if (x.k === 'raw' && y.k === 'raw') return true;
        if (x.k !== 'run' || y.k !== 'run' || x.o !== y.o || x.dir !== y.dir) return false;
        var sr = srcs[x.o], d = x.ub - y.ua; if (sr.cl) d = ((d % sr.ns) + sr.ns + sr.ns / 2) % sr.ns - sr.ns / 2;
        return Math.abs(d) < 1e-9;
      };
      var M = [];
      E.forEach(function (e) {
        var p = M[M.length - 1];
        if (p && same(p, e)) { if (e.k === 'run') p.ub += e.ub - e.ua; else p.pts.push(V[e.v0]); return; }
        M.push(e);
      });
      if (M.length > 1 && same(M[M.length - 1], M[0])) { // the last one runs on into the first
        var L = M.pop(), F = M[0];
        if (F.k === 'run') { F.ub = L.ub + (F.ub - F.ua); F.ua = L.ua; } else F.pts = L.pts.concat([V[F.v0]], F.pts);
        F.v0 = L.v0;
      }
      if (M.length === 1 && M[0].k === 'run') { // one source all the way round: its own pieces from its first node
        var R0 = M[0], sp = R0.ub - R0.ua, s0 = Math.round(R0.ua);
        if (Math.abs(Math.abs(sp) - srcs[R0.o].ns) < 1e-6) { R0.ua = s0; R0.ub = s0 + sp; }
      }
      var m = M.length, J = [];
      for (i = 0; i < m; i++) { // the corner where element i starts
        var P = M[(i - 1 + m) % m], C = M[i], vq = V[C.v0];
        if (P.k === 'run' && C.k === 'run' && P.o !== C.o) { var r = cross(srcs[P.o], P.ub, srcs[C.o], C.ua); if (r) { P.ub = r[0]; C.ua = r[1]; } }
        J[i] = C.k === 'run' ? ptAt(srcs[C.o], C.ua) : P.k === 'run' ? ptAt(srcs[P.o], P.ub) : vq;
      }
      var pcs = [];
      for (i = 0; i < m; i++) {
        var e = M[i], A0 = J[i], B0 = J[(i + 1) % m], got;
        if (e.k === 'run') got = runPieces(srcs[e.o], e.ua, e.ub, e.dir);
        else if (e.k === 'line') got = [[A0, A0, B0, B0]];
        else got = fitOpen([A0].concat(e.pts, [B0]), tol || 0.4);
        if (!got.length) continue;
        var f0 = got[0], g0 = [A0[0] - f0[0][0], A0[1] - f0[0][1]]; f0[0] = A0.slice(); f0[1] = [f0[1][0] + g0[0], f0[1][1] + g0[1]];
        var fl = got[got.length - 1], gl = [B0[0] - fl[3][0], B0[1] - fl[3][1]]; fl[3] = B0.slice(); fl[2] = [fl[2][0] + gl[0], fl[2][1] + gl[1]];
        pcs = pcs.concat(got);
      }
      pcs = pcs.filter(function (b) { return hyp(b[0], b[1]) + hyp(b[1], b[2]) + hyp(b[2], b[3]) > 1e-3; });
      for (i = 0; i < pcs.length; i++) { var pv = pcs[(i - 1 + pcs.length) % pcs.length], cu = pcs[i], dd = [pv[3][0] - cu[0][0], pv[3][1] - cu[0][1]]; cu[0] = pv[3].slice(); cu[1] = [cu[1][0] + dd[0], cu[1][1] + dd[1]]; }
      if (pcs.length < 2) return null;
      var N = pcs.map(function (b, k) { var pv2 = pcs[(k - 1 + pcs.length) % pcs.length]; return { a: P2(b[0]), o: P2(b[1]), i: P2(pv2[2]), t: 'c' }; });
      N.forEach(function (nd) { nd.t = inferType(nd); });
      // the safety net: the same area as the cut polygon, or the fitting of before is used
      var area = function (Q) { var s = 0; for (var z = 0; z < Q.length; z++) { var u = Q[z], w = Q[(z + 1) % Q.length]; s += u[0] * w[1] - w[0] * u[1]; } return s / 2; };
      var Q = []; pcs.forEach(function (b) { for (var z = 0; z < 16; z++) Q.push(bez(b[0], b[1], b[2], b[3], z / 16)); });
      var A1 = Math.abs(area(V)), A2 = Math.abs(area(Q)), per = 0; V.forEach(function (q, z) { per += hyp(q, V[(z + 1) % n]); });
      if (!isFinite(A2) || Math.abs(A1 - A2) > Math.max(0.5, 0.01 * A1, 0.2 * per)) return null;
      return N;
    };
  }
  var path = { nodesOf: nodesOf, cv: pathCv, toPath: toPath, inferType: inferType, setType: setType, keepType: keepType, closestSeg: closestSeg,
    splitSeg: splitSeg, bend: bend, moveNodes: moveNodes, moveHandle: moveHandle, reverse: revNodes, copy: copyNodes, del: delNodes,
    breakAt: breakNode, join: joinPaths, close: closeNodes, straighten: straighten, curve: curveSegs, isStraight: isStraight, segCount: segCount, fitRing: fitRing, rebuilder: rebuilder };
  window.QNCurves = { KINDS: KINDS, path: path, sample: sample, sampleT: sampleT, apply: apply, fit: fit, convert: convert, nearest: nearest, movePt: movePt,
    insertAt: insertAt, removePt: removePt, addPt: addPt, breakAt: breakAt, join: join, close: close, closestOn: closestOn, isAnchor: isAnchor, spline: spline, clone: clone };
})();
