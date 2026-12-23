/* TraceLab — Signal smoothing, curve fitting, resampling, simplification & statistics */
(function (CL) {
  'use strict';

  const Analysis = {};

  /** Sort points along X (dir = 1 asc, -1 desc) */
  Analysis.sortByX = (pts, dir = 1) => pts.slice().sort((a, b) => (a.x - b.x) * dir);

  /** Sort points along Y (dir = 1 asc, -1 desc) */
  Analysis.sortByY = (pts, dir = 1) => pts.slice().sort((a, b) => (a.y - b.y) * dir);

  /** Nearest-neighbor ordering */
  Analysis.sortNearest = function (pts) {
    if (pts.length <= 2) return pts.slice();
    const rem = pts.slice();
    const out = [rem.shift()];
    while (rem.length) {
      const last = out[out.length - 1];
      let best = 0, bd = Infinity;
      for (let i = 0; i < rem.length; i++) {
        const d = (rem[i].x - last.x) ** 2 + (rem[i].y - last.y) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      out.push(rem.splice(best, 1)[0]);
    }
    return out;
  };

  /** Linear interpolation of Y at given X for sorted array */
  Analysis.interpAtX = function (pts, x) {
    if (!pts || !pts.length) return NaN;
    if (pts.length === 1) return pts[0].y;
    const s = pts[0].x <= pts[pts.length - 1].x ? pts : pts.slice().sort((a, b) => a.x - b.x);
    if (x < s[0].x || x > s[s.length - 1].x) return NaN;
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i], b = s[i + 1];
      if (x >= a.x && x <= b.x) {
        const span = b.x - a.x;
        if (Math.abs(span) < 1e-12) return (a.y + b.y) * 0.5;
        return a.y + (b.y - a.y) * ((x - a.x) / span);
      }
    }
    return NaN;
  };

  /** Linear interpolation of X at given Y for Y-sorted array */
  Analysis.interpAtY = function (pts, y) {
    if (!pts || !pts.length) return NaN;
    if (pts.length === 1) return pts[0].x;
    const s = pts.slice().sort((a, b) => a.y - b.y);
    if (y < s[0].y || y > s[s.length - 1].y) return NaN;
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i], b = s[i + 1];
      if (y >= a.y && y <= b.y) {
        const span = b.y - a.y;
        if (Math.abs(span) < 1e-12) return (a.x + b.x) * 0.5;
        return a.x + (b.x - a.x) * ((y - a.y) / span);
      }
    }
    return NaN;
  };

  /** Moving average smoothing (keeps endpoints anchored) */
  Analysis.smoothMovingAvg = function (pts, strength = 2) {
    if (pts.length < 3 || strength <= 0) return pts.map(p => ({ x: p.x, y: p.y }));
    const passes = Math.max(1, Math.round(strength));
    let cur = pts.map(p => ({ x: p.x, y: p.y }));
    for (let pass = 0; pass < passes; pass++) {
      const next = cur.map(p => ({ x: p.x, y: p.y }));
      for (let i = 1; i < cur.length - 1; i++) {
        next[i].y = cur[i - 1].y * 0.25 + cur[i].y * 0.5 + cur[i + 1].y * 0.25;
      }
      cur = next;
    }
    return cur;
  };

  /** Gaussian kernel smoothing over Y (preserves X positions & endpoints) */
  Analysis.smoothGaussian = function (pts, sigma = 2) {
    if (pts.length < 3 || sigma <= 0.1) return pts.map(p => ({ x: p.x, y: p.y }));
    const r = Math.max(1, Math.min(20, Math.ceil(sigma * 2.5)));
    const kernel = [];
    for (let k = -r; k <= r; k++) kernel.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
    const out = pts.map((p, i) => {
      if (i === 0 || i === pts.length - 1) return { x: p.x, y: p.y };
      let sw = 0, sy = 0;
      for (let k = -r; k <= r; k++) {
        const idx = Math.max(0, Math.min(pts.length - 1, i + k));
        const w = kernel[k + r];
        sw += w;
        sy += pts[idx].y * w;
      }
      return { x: p.x, y: sy / sw };
    });
    return out;
  };

  /**
   * Savitzky-Golay smoothing (quadratic polynomial fit on sliding window).
   * Great for scientific curves because it preserves peak height and width!
   */
  Analysis.smoothSavitzkyGolay = function (pts, windowHalf = 3) {
    const n = pts.length;
    const h = Math.max(2, Math.min(12, Math.round(windowHalf)));
    if (n < 2 * h + 1) return Analysis.smoothGaussian(pts, Math.max(1, h * 0.6));
    const m = 2 * h + 1;
    // Compute symmetric quadratic Savitzky-Golay weights for center point
    const weights = new Float64Array(m);
    const norm = (m * (m * m - 4)) / 3;
    let wSum = 0;
    for (let i = -h; i <= h; i++) {
      const w = (3 * (3 * h * h + 3 * h - 1 - 5 * i * i)) / (norm || 1);
      weights[i + h] = w;
      wSum += w;
    }
    const out = pts.map(p => ({ x: p.x, y: p.y }));
    for (let i = 0; i < n; i++) {
      if (i === 0 || i === n - 1) continue;
      if (i < h || i >= n - h) {
        // Gentle local fallback at boundaries
        const a = pts[i - 1].y, b = pts[i].y, c = pts[i + 1].y;
        out[i].y = a * 0.25 + b * 0.5 + c * 0.25;
        continue;
      }
      let sy = 0;
      for (let k = -h; k <= h; k++) sy += pts[i + k].y * weights[k + h];
      out[i].y = sy / (wSum || 1);
    }
    return out;
  };

  /** Apply chosen smoothing method */
  Analysis.smooth = function (pts, method, strength) {
    const s = Number(strength) || 0;
    if (s <= 0 || method === 'none' || pts.length < 3) return pts.map(p => ({ x: p.x, y: p.y }));
    if (method === 'savgol') return Analysis.smoothSavitzkyGolay(pts, Math.max(2, Math.round(s * 0.8 + 1)));
    if (method === 'gaussian') return Analysis.smoothGaussian(pts, Math.max(0.5, s * 0.7));
    if (method === 'moving') return Analysis.smoothMovingAvg(pts, Math.max(1, s));
    if (method === 'spline') {
      const sm = Analysis.smoothGaussian(pts, Math.max(0.6, s * 0.45));
      return Analysis.catmullRomSample(sm, pts.length);
    }
    return pts.map(p => ({ x: p.x, y: p.y }));
  };

  /**
   * Suppress irregular single-point spikes / jumps using median deviation filter.
   * Leaves genuine monotonic trends and gradual drops intact.
   */
  Analysis.suppressSpikes = function (pts, threshold = 2.5) {
    if (pts.length < 5 || threshold <= 0) return pts.map(p => ({ x: p.x, y: p.y }));
    const out = pts.map(p => ({ x: p.x, y: p.y }));
    for (let i = 2; i < pts.length - 2; i++) {
      const neigh = [pts[i - 2].y, pts[i - 1].y, pts[i + 1].y, pts[i + 2].y].sort((a, b) => a - b);
      const med = (neigh[1] + neigh[2]) * 0.5;
      const devs = neigh.map(v => Math.abs(v - med)).sort((a, b) => a - b);
      const mad = Math.max(1.0, (devs[1] + devs[2]) * 0.5);
      if (Math.abs(pts[i].y - med) > threshold * mad * 2.2) {
        out[i].y = (pts[i - 1].y + pts[i + 1].y) * 0.5;
      }
    }
    return out;
  };

  /**
   * Ramer-Douglas-Peucker simplification (preserves corners and peaks).
   */
  Analysis.simplifyRDP = function (pts, eps = 1.5) {
    if (pts.length <= 2 || eps <= 0) return pts.map(p => ({ x: p.x, y: p.y }));
    const keep = new Uint8Array(pts.length);
    keep[0] = 1;
    keep[pts.length - 1] = 1;

    function rec(start, end) {
      if (end <= start + 1) return;
      const a = pts[start], b = pts[end];
      let maxD = -1, maxI = -1;
      for (let i = start + 1; i < end; i++) {
        const d = CL.Math.pointToSegmentDist(pts[i], a, b).d;
        if (d > maxD) { maxD = d; maxI = i; }
      }
      if (maxD > eps && maxI !== -1) {
        keep[maxI] = 1;
        rec(start, maxI);
        rec(maxI, end);
      }
    }
    rec(0, pts.length - 1);
    return pts.filter((_, i) => keep[i]).map(p => ({ x: p.x, y: p.y }));
  };

  /** Resample evenly by arc length to exact N points */
  Analysis.resampleByArcLength = function (pts, count) {
    const n = Math.max(2, Math.round(count));
    if (pts.length < 2) return pts.map(p => ({ x: p.x, y: p.y }));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    }
    const total = cum[cum.length - 1];
    if (total < 1e-9) return pts.slice(0, 1).map(p => ({ x: p.x, y: p.y }));
    const out = [];
    let seg = 0;
    for (let k = 0; k < n; k++) {
      const target = (k / (n - 1)) * total;
      while (seg < cum.length - 2 && cum[seg + 1] < target) seg++;
      const span = cum[seg + 1] - cum[seg] || 1;
      const t = Math.max(0, Math.min(1, (target - cum[seg]) / span));
      out.push({
        x: pts[seg].x + (pts[seg + 1].x - pts[seg].x) * t,
        y: pts[seg].y + (pts[seg + 1].y - pts[seg].y) * t
      });
    }
    return out;
  };

  /** Resample evenly along X axis to exact N points */
  Analysis.resampleByX = function (pts, count) {
    const n = Math.max(2, Math.round(count));
    if (pts.length < 2) return pts.map(p => ({ x: p.x, y: p.y }));
    const s = Analysis.sortByX(pts, 1);
    const x0 = s[0].x, x1 = s[s.length - 1].x;
    const out = [];
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * (i / (n - 1));
      const y = Analysis.interpAtX(s, x);
      if (Number.isFinite(y)) out.push({ x, y });
    }
    return out;
  };

  /**
   * Smart adaptive resampling: preserves high-curvature peaks and sharp corners
   * first, then distributes remaining points evenly along arc length.
   */
  Analysis.resampleSmart = function (pts, count) {
    const n = Math.max(2, Math.round(count));
    if (pts.length <= 2) return pts.map(p => ({ x: p.x, y: p.y }));
    // Binary search RDP tolerance to capture up to ~40% of budget as key corners
    const budgetCorners = Math.max(2, Math.min(Math.floor(n * 0.45), pts.length));
    let lo = 0, hi = 25, best = [pts[0], pts[pts.length - 1]];
    for (let it = 0; it < 12; it++) {
      const mid = (lo + hi) * 0.5;
      const cand = Analysis.simplifyRDP(pts, mid);
      if (cand.length > budgetCorners) lo = mid;
      else { best = cand; hi = mid; }
    }
    // Map simplified anchors to indices in original polyline
    const anchors = new Set([0, pts.length - 1]);
    for (const bp of best) {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - bp.x, pts[i].y - bp.y);
        if (d < bd) { bd = d; bi = i; }
      }
      anchors.add(bi);
    }
    const anchorIdx = Array.from(anchors).sort((a, b) => a - b);
    const totalPts = pts.length;
    const remaining = Math.max(0, n - anchorIdx.length);
    if (remaining === 0) return anchorIdx.map(i => ({ x: pts[i].x, y: pts[i].y }));

    // Compute segment arc lengths between anchors
    const segLens = [];
    let totalLen = 0;
    for (let k = 0; k < anchorIdx.length - 1; k++) {
      let len = 0;
      for (let i = anchorIdx[k]; i < anchorIdx[k + 1]; i++) {
        len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      }
      segLens.push(len);
      totalLen += len;
    }

    const alloc = segLens.map(l => totalLen > 0 ? Math.floor((l / totalLen) * remaining) : 0);
    let used = alloc.reduce((a, b) => a + b, 0);
    // Distribute rounding remainder to longest segments
    const order = segLens.map((l, i) => ({ l, i })).sort((a, b) => b.l - a.l);
    for (let k = 0; used < remaining && k < order.length; k++, used++) alloc[order[k].i]++;

    const out = [];
    for (let k = 0; k < anchorIdx.length - 1; k++) {
      const sub = pts.slice(anchorIdx[k], anchorIdx[k + 1] + 1);
      const subCount = alloc[k] + 2;
      const samp = Analysis.resampleByArcLength(sub, subCount);
      for (let j = 0; j < samp.length - 1; j++) out.push(samp[j]);
    }
    const last = pts[totalPts - 1];
    out.push({ x: last.x, y: last.y });
    return out;
  };

  /** Catmull-Rom centripetal spline sampling */
  Analysis.catmullRomSample = function (pts, count) {
    if (pts.length < 3) return Analysis.resampleByArcLength(pts, count);
    const dense = [];
    const perSeg = Math.max(4, Math.ceil((count * 3) / pts.length));
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let s = 0; s < perSeg; s++) {
        const t = s / perSeg;
        const t2 = t * t, t3 = t2 * t;
        const x = 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
        const y = 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
        dense.push({ x, y });
      }
    }
    dense.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
    return Analysis.resampleByArcLength(dense, count);
  };

  /** Subdivide by inserting midpoint between each consecutive pair */
  Analysis.subdivide = function (pts) {
    if (pts.length < 2) return pts.map(p => ({ x: p.x, y: p.y }));
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      out.push({ x: pts[i].x, y: pts[i].y });
      out.push({ x: (pts[i].x + pts[i + 1].x) * 0.5, y: (pts[i].y + pts[i + 1].y) * 0.5 });
    }
    out.push({ x: pts[pts.length - 1].x, y: pts[pts.length - 1].y });
    return out;
  };

  /**
   * Polynomial least-squares regression via Gaussian elimination.
   * Returns { coeffs, r2, predict(x), label }
   */
  Analysis.fitPolynomial = function (dataPts, degree = 1) {
    const d = Math.max(1, Math.min(5, Math.round(degree)));
    const n = dataPts.length;
    if (n < d + 1) return null;

    // Normalize X for numerical stability
    const xs = dataPts.map(p => p.x), ys = dataPts.map(p => p.y);
    const xMean = xs.reduce((a, b) => a + b, 0) / n;
    const xStd = Math.sqrt(xs.reduce((a, b) => a + (b - xMean) ** 2, 0) / n) || 1;
    const u = xs.map(x => (x - xMean) / xStd);

    const m = d + 1;
    const A = Array.from({ length: m }, () => new Float64Array(m + 1));
    for (let r = 0; r < m; r++) {
      for (let c = 0; c < m; c++) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += Math.pow(u[i], r + c);
        A[r][c] = sum;
      }
      let rhs = 0;
      for (let i = 0; i < n; i++) rhs += ys[i] * Math.pow(u[i], r);
      A[r][m] = rhs;
    }

    // Solve A * w = rhs with partial pivoting
    for (let col = 0; col < m; col++) {
      let piv = col;
      for (let r = col + 1; r < m; r++) {
        if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
      }
      if (Math.abs(A[piv][col]) < 1e-12) return null;
      [A[col], A[piv]] = [A[piv], A[col]];
      for (let r = col + 1; r < m; r++) {
        const f = A[r][col] / A[col][col];
        for (let c = col; c <= m; c++) A[r][c] -= f * A[col][c];
      }
    }
    const w = new Float64Array(m);
    for (let r = m - 1; r >= 0; r--) {
      let sum = A[r][m];
      for (let c = r + 1; c < m; c++) sum -= A[r][c] * w[c];
      w[r] = sum / A[r][r];
    }

    const predict = x => {
      const z = (x - xMean) / xStd;
      let y = 0;
      for (let k = 0; k < m; k++) y += w[k] * Math.pow(z, k);
      return y;
    };

    const yMean = ys.reduce((a, b) => a + b, 0) / n;
    let ssRes = 0, ssTot = 0;
    for (let i = 0; i < n; i++) {
      const e = ys[i] - predict(xs[i]);
      ssRes += e * e;
      ssTot += (ys[i] - yMean) ** 2;
    }
    const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;

    return {
      type: d === 1 ? 'Linear' : `Poly deg ${d}`,
      r2,
      predict,
      label: `${d === 1 ? 'Linear' : 'Poly ' + d}  (R² = ${r2.toFixed(4)})`
    };
  };

  Analysis.fitExponential = function (dataPts) {
    const pos = dataPts.filter(p => p.y > 0);
    if (pos.length < 2) return null;
    const lin = Analysis.fitPolynomial(pos.map(p => ({ x: p.x, y: Math.log(p.y) })), 1);
    if (!lin) return null;
    const predict = x => Math.exp(lin.predict(x));
    const yMean = dataPts.reduce((a, b) => a + b.y, 0) / dataPts.length;
    let ssRes = 0, ssTot = 0;
    for (const p of dataPts) {
      ssRes += (p.y - predict(p.x)) ** 2;
      ssTot += (p.y - yMean) ** 2;
    }
    const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
    return { type: 'Exponential', r2, predict, label: `Exp  (R² = ${r2.toFixed(4)})` };
  };

  Analysis.fitPower = function (dataPts) {
    const pos = dataPts.filter(p => p.x > 0 && p.y > 0);
    if (pos.length < 2) return null;
    const lin = Analysis.fitPolynomial(pos.map(p => ({ x: Math.log(p.x), y: Math.log(p.y) })), 1);
    if (!lin) return null;
    const predict = x => x > 0 ? Math.exp(lin.predict(Math.log(x))) : NaN;
    const yMean = pos.reduce((a, b) => a + b.y, 0) / pos.length;
    let ssRes = 0, ssTot = 0;
    for (const p of pos) {
      ssRes += (p.y - predict(p.x)) ** 2;
      ssTot += (p.y - yMean) ** 2;
    }
    const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
    return { type: 'Power', r2, predict, label: `Power  (R² = ${r2.toFixed(4)})` };
  };

  /** Compute scientific summary statistics on calibrated data points */
  Analysis.stats = function (dataPts) {
    if (!dataPts || !dataPts.length) return null;
    const s = dataPts.slice().sort((a, b) => a.x - b.x);
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    let ySum = 0, peakPt = s[0], troughPt = s[0], auc = 0;
    for (let i = 0; i < s.length; i++) {
      const p = s[i];
      if (p.x < xMin) xMin = p.x;
      if (p.x > xMax) xMax = p.x;
      if (p.y < yMin) { yMin = p.y; troughPt = p; }
      if (p.y > yMax) { yMax = p.y; peakPt = p; }
      ySum += p.y;
      if (i > 0) auc += 0.5 * (s[i - 1].y + p.y) * (p.x - s[i - 1].x);
    }
    return {
      count: s.length,
      xMin, xMax, yMin, yMax,
      yMean: ySum / s.length,
      peak: peakPt,
      trough: troughPt,
      auc
    };
  };

  CL.Analysis = Analysis;
})(window.TraceLab = window.TraceLab || {});
