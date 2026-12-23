/* TraceLab — Computer Vision Engine:
 *  - Auto axis frame & tick mark detection (boxed, L-shaped, dual-axis)
 *  - Automatic legend box & text-row exclusion mask
 *  - Solid & dotted grid line detection
 *  - Dominant curve color palette extraction
 *  - Viterbi / momentum smoothness-regularized auto-tracer with:
 *      • dark-pixel weighted color matching
 *      • solid vs dashed/dotted line-style separation
 *      • hidden/overlapping curve following
 *      • steep vertical drop handling
 *      • magic-wand seed-guided tracing
 *      • fixed-axis snapping & bar chart detection
 */
(function (CL) {
  'use strict';

  const Vision = {};

  function hexToRgb(hex) {
    const h = String(hex || '#000000').replace('#', '');
    const n = h.length === 3 ? h.split('').map(c => c + c).join('') : h.padEnd(6, '0');
    return {
      r: parseInt(n.slice(0, 2), 16) || 0,
      g: parseInt(n.slice(2, 4), 16) || 0,
      b: parseInt(n.slice(4, 6), 16) || 0
    };
  }

  function rgbToHex(r, g, b) {
    const c = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
  }

  function lum(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const l = (mx + mn) * 0.5;
    let h = 0, s = 0;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h, s, l };
  }

  function hueDiff(h1, h2) {
    let d = Math.abs(h1 - h2) % 360;
    return d > 180 ? 360 - d : d;
  }

  function getImageData(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  }

  /** Estimate background luminance (median sample of corners/edges) */
  function estimateBgLum(img) {
    const { data, width: W, height: H } = img;
    const samples = [];
    const stepX = Math.max(1, Math.floor(W / 24));
    const stepY = Math.max(1, Math.floor(H / 24));
    for (let x = 0; x < W; x += stepX) {
      for (const y of [0, 1, H - 2, H - 1]) {
        const i = (y * W + x) * 4;
        samples.push(lum(data[i], data[i + 1], data[i + 2]));
      }
    }
    for (let y = 0; y < H; y += stepY) {
      for (const x of [0, 1, W - 2, W - 1]) {
        const i = (y * W + x) * 4;
        samples.push(lum(data[i], data[i + 1], data[i + 2]));
      }
    }
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length * 0.7)] || 255;
  }

  /** Find longest nearly continuous dark run in a row or column */
  function longestRun(lineIsInk, gapTol = 4) {
    let bestLen = 0, bestStart = 0, bestEnd = 0;
    let curStart = -1, lastInk = -1;
    for (let i = 0; i < lineIsInk.length; i++) {
      if (lineIsInk[i]) {
        if (curStart < 0) curStart = i;
        lastInk = i;
        const len = lastInk - curStart + 1;
        if (len > bestLen) { bestLen = len; bestStart = curStart; bestEnd = lastInk; }
      } else if (curStart >= 0 && i - lastInk > gapTol) {
        curStart = -1;
      }
    }
    return { len: bestLen, start: bestStart, end: bestEnd };
  }

  /** Merge close candidate axis line indices by keeping strongest weighted center */
  function clusterLines(cands, maxGap = 4) {
    if (!cands.length) return [];
    const sorted = cands.slice().sort((a, b) => a.pos - b.pos);
    const groups = [];
    for (const c of sorted) {
      const g = groups[groups.length - 1];
      if (g && c.pos - g[g.length - 1].pos <= maxGap) g.push(c);
      else groups.push([c]);
    }
    return groups.map(g => {
      let sw = 0, sp = 0, start = Infinity, end = -1, maxLen = 0;
      let sr = 0, sg = 0, sb = 0, sc = 0;
      for (const c of g) {
        const w = c.len * c.density;
        sw += w; sp += c.pos * w;
        if (c.start < start) start = c.start;
        if (c.end > end) end = c.end;
        if (c.len > maxLen) maxLen = c.len;
        sr += c.r; sg += c.g; sb += c.b; sc++;
      }
      return {
        pos: sp / (sw || 1),
        start, end,
        len: maxLen,
        density: sw / g.length,
        color: { r: sr / sc, g: sg / sc, b: sb / sc }
      };
    });
  }

  /**
   * Automatically detect plot axes frame and tick mark positions.
   * Works on boxed plots, L-shaped plots, faint grids, and dual-Y-axis colored plots.
   */
  Vision.detectAxes = function (canvas, opts = {}) {
    const img = getImageData(canvas);
    const { data, width: W, height: H } = img;
    const bg = estimateBgLum(img);
    const inkThr = Math.min(bg - 35, 205); // accepts dark gray, black, blue/red colored axes
    const useTicks = opts.useTicks !== false;
    const ySide = opts.ySide || 'auto'; // 'auto' | 'left' | 'right'

    const minHLen = Math.round(W * 0.28);
    const minVLen = Math.round(H * 0.28);

    const hCands = [];
    const rowBuf = new Uint8Array(W);
    for (let y = 1; y < H - 1; y++) {
      let count = 0, sr = 0, sg = 0, sb = 0;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const l = lum(r, g, b);
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const isInk = (l < inkThr) || (sat > 40 && l < bg - 20);
        rowBuf[x] = isInk ? 1 : 0;
        if (isInk) { count++; sr += r; sg += g; sb += b; }
      }
      if (count < minHLen * 0.6) continue;
      const run = longestRun(rowBuf, 6);
      if (run.len >= minHLen) {
        let filled = 0;
        for (let x = run.start; x <= run.end; x++) filled += rowBuf[x];
        const density = filled / (run.len || 1);
        if (density >= 0.72) {
          hCands.push({ pos: y, start: run.start, end: run.end, len: run.len, density, r: sr / count, g: sg / count, b: sb / count });
        }
      }
    }

    const vCands = [];
    const colBuf = new Uint8Array(H);
    for (let x = 1; x < W - 1; x++) {
      let count = 0, sr = 0, sg = 0, sb = 0;
      for (let y = 0; y < H; y++) {
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const l = lum(r, g, b);
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        const isInk = (l < inkThr) || (sat > 40 && l < bg - 20);
        colBuf[y] = isInk ? 1 : 0;
        if (isInk) { count++; sr += r; sg += g; sb += b; }
      }
      if (count < minVLen * 0.6) continue;
      const run = longestRun(colBuf, 6);
      if (run.len >= minVLen) {
        let filled = 0;
        for (let y = run.start; y <= run.end; y++) filled += colBuf[y];
        const density = filled / (run.len || 1);
        if (density >= 0.72) {
          vCands.push({ pos: x, start: run.start, end: run.end, len: run.len, density, r: sr / count, g: sg / count, b: sb / count });
        }
      }
    }

    const hLines = clusterLines(hCands, 5);
    const vLines = clusterLines(vCands, 5);

    // Filter out image border artifacts right at 0/1 or W-1/H-1 unless no inner line exists
    const innerH = hLines.filter(l => l.pos > 3 && l.pos < H - 3);
    const innerV = vLines.filter(l => l.pos > 3 && l.pos < W - 3);
    const hs = innerH.length >= 1 ? innerH : hLines;
    const vs = innerV.length >= 1 ? innerV : vLines;

    if (!hs.length || !vs.length) {
      // Fallback safe margins
      const left = Math.round(W * 0.14), right = Math.round(W * 0.94);
      const top = Math.round(H * 0.08), bottom = Math.round(H * 0.85);
      return {
        detected: false,
        frame: { left, right, top, bottom },
        cal: [
          { x: left, y: bottom },
          { x: right, y: bottom },
          { x: left, y: bottom },
          { x: left, y: top }
        ],
        xTicks: [], yTicks: [], hasTop: false, hasRight: false, chosenY: 'left'
      };
    }

    // Choose bottom X axis (prefer lower half & longest line)
    const lowerH = hs.filter(l => l.pos > H * 0.45).sort((a, b) => (b.len * (b.pos / H)) - (a.len * (a.pos / H)));
    const bottomAxis = lowerH[0] || hs[hs.length - 1];

    // Choose top X axis (upper half spanning similarly to bottom)
    const upperH = hs.filter(l => l.pos < bottomAxis.pos - H * 0.25 && Math.abs(l.len - bottomAxis.len) < W * 0.25)
      .sort((a, b) => a.pos - b.pos);
    const topAxis = upperH[0] || null;

    // Choose left Y axis (left half)
    const leftVs = vs.filter(l => l.pos < bottomAxis.start + (bottomAxis.end - bottomAxis.start) * 0.35)
      .sort((a, b) => Math.abs(a.pos - bottomAxis.start) - Math.abs(b.pos - bottomAxis.start));
    const leftAxis = leftVs[0] || vs.slice().sort((a, b) => a.pos - b.pos)[0];

    // Choose right Y axis (right half)
    const rightVs = vs.filter(l => l.pos > leftAxis.pos + W * 0.25 && Math.abs(l.pos - bottomAxis.end) < W * 0.2)
      .sort((a, b) => Math.abs(a.pos - bottomAxis.end) - Math.abs(b.pos - bottomAxis.end));
    const rightAxis = rightVs[0] || null;

    const frame = {
      left: Math.round(leftAxis.pos),
      right: Math.round(rightAxis ? rightAxis.pos : bottomAxis.end),
      top: Math.round(topAxis ? topAxis.pos : Math.min(leftAxis.start, rightAxis ? rightAxis.start : leftAxis.start)),
      bottom: Math.round(bottomAxis.pos)
    };

    // Guard against degenerate frame
    if (frame.right <= frame.left + 20) { frame.left = Math.round(W * 0.14); frame.right = Math.round(W * 0.94); }
    if (frame.bottom <= frame.top + 20) { frame.top = Math.round(H * 0.08); frame.bottom = Math.round(H * 0.85); }

    // Detect dual-axis color difference (e.g. left blue, right red)
    let chosenY = 'left';
    if (ySide === 'right' && rightAxis) chosenY = 'right';
    else if (ySide === 'auto' && rightAxis) {
      const lHsl = rgbToHsl(leftAxis.color.r, leftAxis.color.g, leftAxis.color.b);
      const rHsl = rgbToHsl(rightAxis.color.r, rightAxis.color.g, rightAxis.color.b);
      if (opts.targetColor && (lHsl.s > 0.25 || rHsl.s > 0.25)) {
        const tc = hexToRgb(opts.targetColor);
        const dl = Math.hypot(tc.r - leftAxis.color.r, tc.g - leftAxis.color.g, tc.b - leftAxis.color.b);
        const dr = Math.hypot(tc.r - rightAxis.color.r, tc.g - rightAxis.color.g, tc.b - rightAxis.color.b);
        chosenY = dr + 25 < dl ? 'right' : 'left';
      }
    }

    // Detect tick marks along bottom X axis
    const xTicks = [];
    const yTicks = [];
    const yAxisX = chosenY === 'right' ? frame.right : frame.left;

    const isInkPx = (x, y) => {
      if (x < 0 || x >= W || y < 0 || y >= H) return false;
      const i = (y * W + x) * 4;
      const l = lum(data[i], data[i + 1], data[i + 2]);
      const sat = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
      return l < inkThr || (sat > 35 && l < bg - 18);
    };

    if (useTicks) {
      // Check inward & outward ticks along bottom X axis (length 2..12px)
      const tickXMap = new Array(frame.right - frame.left + 1).fill(0);
      for (let x = frame.left; x <= frame.right; x++) {
        let up = 0, dn = 0;
        for (let k = 2; k <= 9; k++) if (isInkPx(x, frame.bottom - k)) up++;
        for (let k = 2; k <= 9; k++) if (isInkPx(x, frame.bottom + k)) dn++;
        // Require a real short vertical stub, not a tall curve/grid spanning >12px
        const upFar = isInkPx(x, frame.bottom - 16) && isInkPx(x, frame.bottom - 20);
        const dnFar = isInkPx(x, frame.bottom + 14) && isInkPx(x, frame.bottom + 18);
        if ((up >= 2 && !upFar) || (dn >= 2 && !dnFar)) tickXMap[x - frame.left] = Math.max(up, dn);
      }
      // Cluster ticks (reject overly wide blobs caused by curves grazing axis)
      for (let i = 0; i < tickXMap.length; i++) {
        if (!tickXMap[i]) continue;
        const s = i;
        let sw = 0, sx = 0;
        while (i < tickXMap.length && tickXMap[i]) { sx += i * tickXMap[i]; sw += tickXMap[i]; i++; }
        if (i - s > 4) continue;
        const pos = Math.round(frame.left + sx / sw);
        if (pos >= frame.left && pos <= frame.right) xTicks.push(pos);
      }

      // Check ticks along chosen Y axis
      const dirIn = chosenY === 'right' ? -1 : 1;
      const tickYMap = new Array(frame.bottom - frame.top + 1).fill(0);
      for (let y = frame.top; y <= frame.bottom; y++) {
        let ins = 0, outs = 0;
        for (let k = 2; k <= 9; k++) if (isInkPx(yAxisX + dirIn * k, y)) ins++;
        for (let k = 2; k <= 9; k++) if (isInkPx(yAxisX - dirIn * k, y)) outs++;
        const inFar = isInkPx(yAxisX + dirIn * 16, y) && isInkPx(yAxisX + dirIn * 20, y);
        const outFar = isInkPx(yAxisX - dirIn * 14, y) && isInkPx(yAxisX - dirIn * 18, y);
        if ((ins >= 2 && !inFar) || (outs >= 2 && !outFar)) tickYMap[y - frame.top] = Math.max(ins, outs);
      }
      for (let i = 0; i < tickYMap.length; i++) {
        if (!tickYMap[i]) continue;
        const s = i;
        let sw = 0, sy = 0;
        while (i < tickYMap.length && tickYMap[i]) { sy += i * tickYMap[i]; sw += tickYMap[i]; i++; }
        if (i - s > 4) continue;
        const pos = Math.round(frame.top + sy / sw);
        if (pos >= frame.top && pos <= frame.bottom) yTicks.push(pos);
      }
    }

    // Only snap X1/X2 and Y1/Y2 to ticks when ticks lie cleanly near outer frame (within 7%)
    const spanX = frame.right - frame.left;
    const spanY = frame.bottom - frame.top;
    let x1 = frame.left, x2 = frame.right;
    if (useTicks && xTicks.length >= 2) {
      const first = xTicks[0], last = xTicks[xTicks.length - 1];
      if (last - first >= spanX * 0.6) {
        if (first - frame.left <= spanX * 0.04) x1 = first;
        if (frame.right - last <= spanX * 0.04) x2 = last;
      }
    }
    let y1 = frame.bottom, y2 = frame.top;
    if (useTicks && yTicks.length >= 2) {
      const first = yTicks[0], last = yTicks[yTicks.length - 1]; // top-to-bottom
      if (last - first >= spanY * 0.6) {
        if (frame.bottom - last <= spanY * 0.04) y1 = last;
        if (first - frame.top <= spanY * 0.04) y2 = first;
      }
    }

    const cal = [
      { x: x1, y: frame.bottom },
      { x: x2, y: frame.bottom },
      { x: yAxisX, y: y1 },
      { x: yAxisX, y: y2 }
    ];

    return {
      detected: true,
      frame,
      cal,
      xTicks,
      yTicks,
      hasTop: !!topAxis,
      hasRight: !!rightAxis,
      chosenY,
      dualColor: rightAxis && (rgbToHsl(leftAxis.color.r, leftAxis.color.g, leftAxis.color.b).s > 0.25 ||
        rgbToHsl(rightAxis.color.r, rightAxis.color.g, rightAxis.color.b).s > 0.25)
    };
  };

  /**
   * Build automatic legend exclusion mask (Uint8Array of W*H: 1 = exclude).
   * Detects both bordered rectangular legend boxes AND borderless legend text blocks.
   */
  Vision.detectLegendMask = function (img, frame) {
    const { data, width: W, height: H } = img;
    const mask = new Uint8Array(W * H);
    if (!frame) return mask;

    const bg = estimateBgLum(img);
    const L = Math.max(2, frame.left + 3), R = Math.min(W - 3, frame.right - 3);
    const T = Math.max(2, frame.top + 3), B = Math.min(H - 3, frame.bottom - 3);
    const pw = R - L, ph = B - T;
    if (pw < 30 || ph < 30) return mask;

    const isDark = (x, y) => {
      const i = (y * W + x) * 4;
      return lum(data[i], data[i + 1], data[i + 2]) < Math.min(bg - 45, 190);
    };

    // Pass 1: Bordered rectangular legend boxes strictly inside the plot
    const hSegs = [];
    for (let y = T + 1; y < B - 1; y++) {
      let start = -1;
      for (let x = L; x <= R; x++) {
        const d = isDark(x, y);
        if (d && start < 0) start = x;
        else if ((!d || x === R) && start >= 0) {
          const end = d ? x : x - 1;
          const len = end - start + 1;
          if (len >= 38 && len < pw * 0.62) {
            // Confirm it's a thin horizontal border (not part of a filled bar)
            let thin = 0;
            for (let xx = start + 3; xx < end - 3; xx += 4) {
              if (!isDark(xx, y - 3) || !isDark(xx, y + 3)) thin++;
            }
            if (thin > 2) hSegs.push({ y, x1: start, x2: end, len });
          }
          start = -1;
        }
      }
    }

    const boxes = [];
    for (let i = 0; i < hSegs.length; i++) {
      const top = hSegs[i];
      for (let j = i + 1; j < hSegs.length; j++) {
        const bot = hSegs[j];
        const bh = bot.y - top.y;
        if (bh < 18 || bh > ph * 0.55) continue;
        if (Math.abs(top.x1 - bot.x1) > 6 || Math.abs(top.x2 - bot.x2) > 6) continue;
        const bx1 = Math.min(top.x1, bot.x1), bx2 = Math.max(top.x2, bot.x2);
        // Verify vertical left and right walls are mostly dark
        let lHit = 0, rHit = 0;
        for (let yy = top.y; yy <= bot.y; yy++) {
          if (isDark(bx1, yy) || isDark(bx1 + 1, yy)) lHit++;
          if (isDark(bx2, yy) || isDark(bx2 - 1, yy)) rHit++;
        }
        if (lHit / (bh + 1) >= 0.78 && rHit / (bh + 1) >= 0.78) {
          // Verify box interior is mostly background (white/light) so it's a legend, not a giant shape
          let light = 0, tot = 0;
          for (let yy = top.y + 3; yy < bot.y - 2; yy += 2) {
            for (let xx = bx1 + 3; xx < bx2 - 2; xx += 2) {
              const idx = (yy * W + xx) * 4;
              if (lum(data[idx], data[idx + 1], data[idx + 2]) > bg - 35) light++;
              tot++;
            }
          }
          if (tot > 0 && light / tot > 0.52) {
            boxes.push({ x1: Math.max(L, bx1 - 3), y1: Math.max(T, top.y - 3), x2: Math.min(R, bx2 + 3), y2: Math.min(B, bot.y + 3) });
            break;
          }
        }
      }
    }

    for (const bx of boxes) {
      for (let y = bx.y1; y <= bx.y2; y++) {
        for (let x = bx.x1; x <= bx.x2; x++) mask[y * W + x] = 1;
      }
    }

    // Pass 2: Detect borderless legend text blocks via high horizontal transition density (text glyphs)
    // Only in top-left, top-right, bottom-left, bottom-right quadrants to avoid erasing jagged line plots!
    const tile = 10;
    const txN = Math.ceil(pw / tile), tyN = Math.ceil(ph / tile);
    const textTiles = new Uint8Array(txN * tyN);
    for (let ty = 0; ty < tyN; ty++) {
      for (let tx = 0; tx < txN; tx++) {
        const x0 = L + tx * tile, y0 = T + ty * tile;
        const x1 = Math.min(R, x0 + tile), y1 = Math.min(B, y0 + tile);
        let transitions = 0, ink = 0, total = 0;
        for (let y = y0; y < y1; y++) {
          let prev = false;
          for (let x = x0; x < x1; x++) {
            const idx = (y * W + x) * 4;
            const d = lum(data[idx], data[idx + 1], data[idx + 2]) < Math.min(bg - 45, 195);
            if (d) ink++;
            if (d !== prev) transitions++;
            prev = d;
            total++;
          }
        }
        const frac = ink / (total || 1);
        // Text tiles have many horizontal light↔dark transitions per row
        if (frac > 0.08 && frac < 0.6 && transitions / (y1 - y0 || 1) >= 4.2) {
          textTiles[ty * txN + tx] = 1;
        }
      }
    }
    // Expand any cluster of >= 3 neighboring text tiles (and include small horizontal swatch beside them)
    for (let ty = 0; ty < tyN; ty++) {
      for (let tx = 0; tx < txN; tx++) {
        if (!textTiles[ty * txN + tx]) continue;
        let neighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = ty + dy, nx = tx + dx;
            if (ny >= 0 && ny < tyN && nx >= 0 && nx < txN && textTiles[ny * txN + nx]) neighbors++;
          }
        }
        if (neighbors >= 4) {
          const x0 = Math.max(L, L + (tx - 1) * tile - 2);
          const x1 = Math.min(R, L + (tx + 1) * tile + 2);
          const y0 = Math.max(T, T + ty * tile - 2);
          const y1 = Math.min(B, T + (ty + 1) * tile + 2);
          // Only mask in typical legend corner zones (avoid middle of plot)
          const rx = (L + tx * tile - L) / pw, ry = (T + ty * tile - T) / ph;
          const inCorner = (ry < 0.42 && (rx < 0.58 || rx > 0.42)) || (ry > 0.62 && rx < 0.48);
          if (inCorner) {
            for (let y = y0; y <= y1; y++) {
              for (let x = x0; x <= x1; x++) mask[y * W + x] = 1;
            }
          }
        }
      }
    }

    return mask;
  };

  /**
   * Detect neutral grid rows/columns (both faint solid gray grids AND dark dotted grids).
   * Returns { rowGrid: Float32Array(H), colGrid: Float32Array(W) } in [0..1].
   */
  Vision.detectGridMap = function (img, frame, legendMask) {
    const { data, width: W, height: H } = img;
    const rowGrid = new Float32Array(H);
    const colGrid = new Float32Array(W);
    if (!frame) return { rowGrid, colGrid };

    const bg = estimateBgLum(img);
    const L = Math.max(2, frame.left + 4), R = Math.min(W - 3, frame.right - 4);
    const T = Math.max(2, frame.top + 4), B = Math.min(H - 3, frame.bottom - 4);

    // Measure neutral dark coverage per row & detect periodic/spanning grid structure
    for (let y = T; y <= B; y++) {
      let neut = 0, bins = 0, totalBins = 10;
      const binHits = new Uint8Array(totalBins);
      for (let x = L; x <= R; x++) {
        if (legendMask && legendMask[y * W + x]) continue;
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const l = lum(r, g, b);
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (l < bg - 16 && sat < 26) {
          neut++;
          const bi = Math.min(totalBins - 1, Math.floor(((x - L) / (R - L + 1)) * totalBins));
          binHits[bi] = 1;
        }
      }
      for (let k = 0; k < totalBins; k++) bins += binHits[k];
      const frac = neut / (R - L + 1);
      // Either a faint solid line spanning almost whole width, OR a dotted line present in >= 7 of 10 bins
      if ((frac > 0.35 && bins >= 7) || (frac > 0.14 && bins >= 8)) {
        rowGrid[y] = Math.min(1, bins / totalBins);
      }
    }

    for (let x = L; x <= R; x++) {
      let neut = 0, bins = 0, totalBins = 10;
      const binHits = new Uint8Array(totalBins);
      for (let y = T; y <= B; y++) {
        if (legendMask && legendMask[y * W + x]) continue;
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const l = lum(r, g, b);
        const sat = Math.max(r, g, b) - Math.min(r, g, b);
        if (l < bg - 16 && sat < 26) {
          neut++;
          const bi = Math.min(totalBins - 1, Math.floor(((y - T) / (B - T + 1)) * totalBins));
          binHits[bi] = 1;
        }
      }
      for (let k = 0; k < totalBins; k++) bins += binHits[k];
      const frac = neut / (B - T + 1);
      if ((frac > 0.35 && bins >= 7) || (frac > 0.14 && bins >= 8)) {
        colGrid[x] = Math.min(1, bins / totalBins);
      }
    }

    return { rowGrid, colGrid };
  };

  /**
   * Automatically discover dominant curve colors inside the plot frame.
   */
  Vision.detectPalette = function (canvas, frame, opts = {}) {
    const img = getImageData(canvas);
    const { data, width: W, height: H } = img;
    const bg = estimateBgLum(img);
    const f = frame || { left: Math.round(W * 0.1), right: Math.round(W * 0.92), top: Math.round(H * 0.08), bottom: Math.round(H * 0.88) };
    const legendMask = opts.autoLegend !== false ? Vision.detectLegendMask(img, f) : null;
    const grid = Vision.detectGridMap(img, f, legendMask);

    const L = Math.max(2, f.left + 4), R = Math.min(W - 3, f.right - 4);
    const T = Math.max(2, f.top + 4), B = Math.min(H - 3, f.bottom - 4);

    // Hue histogram (24 bins) weighted by chroma & darkness for pure vivid curve colors!
    const hueBins = Array.from({ length: 24 }, () => ({ count: 0, sw: 0, sr: 0, sg: 0, sb: 0 }));
    let blackCount = 0, bsr = 0, bsg = 0, bsb = 0;

    for (let y = T; y <= B; y++) {
      for (let x = L; x <= R; x++) {
        if (legendMask && legendMask[y * W + x]) continue;
        const i = (y * W + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const l = lum(r, g, b);
        if (l > bg - 26) continue;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const hsl = rgbToHsl(r, g, b);
        // Require real perceptual chroma (never treat JPEG near-black (0,2,0) as chromatic!)
        if (chroma >= 32 && hsl.s >= 0.22 && hsl.l >= 0.08 && hsl.l < 0.85) {
          const w = (chroma / 255) * ((bg - l) / 200);
          const bi = Math.floor(hsl.h / 15) % 24;
          hueBins[bi].count++;
          hueBins[bi].sw += w;
          hueBins[bi].sr += r * w;
          hueBins[bi].sg += g * w;
          hueBins[bi].sb += b * w;
        } else if (l < 105 && chroma < 32 && grid.rowGrid[y] < 0.5 && grid.colGrid[x] < 0.5) {
          blackCount++; bsr += r; bsg += g; bsb += b;
        }
      }
    }

    // Merge adjacent hue peaks (20° window so orange & yellow stay separate!)
    const minPx = Math.max(20, Math.round((R - L) * 0.08));
    const sortedHue = hueBins.map((b, i) => ({ ...b, i })).filter(b => b.count >= minPx).sort((a, b) => b.count - a.count);
    const picked = [];
    for (const b of sortedHue) {
      const r = b.sr / (b.sw || 1), g = b.sg / (b.sw || 1), bl = b.sb / (b.sw || 1);
      const hsl = rgbToHsl(r, g, bl);
      const dup = picked.find(p => !p.isNeutral && hueDiff(p.h, hsl.h) < 20);
      if (dup) {
        dup.count += b.count;
        continue;
      }
      picked.push({
        hex: rgbToHex(r, g, bl),
        r: Math.round(r), g: Math.round(g), b: Math.round(bl),
        h: hsl.h,
        count: b.count,
        isNeutral: false
      });
    }

    if (blackCount >= minPx) {
      picked.push({
        hex: rgbToHex(bsr / blackCount, bsg / blackCount, bsb / blackCount),
        r: Math.round(bsr / blackCount), g: Math.round(bsg / blackCount), b: Math.round(bsb / blackCount),
        h: 0,
        count: blackCount,
        isNeutral: true
      });
    }

    return picked.sort((a, b) => b.count - a.count).slice(0, opts.maxColors || 8);
  };

  /**
   * Build pixel match score matrix for target color inside the search window.
   * Strongly emphasizes DARK / VIVID curve pixels so anti-aliasing & pale grids are rejected!
   */
  function scorePixel(r, g, b, target, tHsl, bg, tol, darkOnly, isNeutralTarget) {
    const l = lum(r, g, b);
    if (l > bg - 20) return 0; // white / background

    const hsl = rgbToHsl(r, g, b);

    if (isNeutralTarget) {
      // Match dark black/charcoal lines (reject vivid colors & pale gray grids)
      const maxLum = Math.min(155, 62 + tol * 1.1);
      if (l > maxLum) return 0;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma > 42 && hsl.s > 0.34) return 0;
      const darkScore = 1 - l / (maxLum + 1);
      return Math.pow(darkScore, 0.78);
    }

    // Colored target: reject neutral gray/black/white pixels
    const minSat = darkOnly ? 0.20 : 0.14;
    if (hsl.s < minSat) return 0;

    // Combine perceptual RGB distance and Hue distance for robustness across JPEG compression
    const dr = r - target.r, dg = g - target.g, db = b - target.b;
    const rgbDist = Math.sqrt(0.30 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
    const hDist = hueDiff(hsl.h, tHsl.h);
    const maxHue = Math.max(16, Math.min(42, tol * 0.52));
    if (hDist > maxHue && rgbDist > tol * 0.72) return 0;
    if (rgbDist > tol * 1.45) return 0;

    const rgbScore = Math.max(0, 1 - rgbDist / (tol * 1.45));
    const hueScore = Math.max(0, 1 - hDist / (maxHue + 4));
    const darknessBoost = Math.min(1, (bg - l) / 95);
    const satBoost = Math.min(1, hsl.s / Math.max(0.25, tHsl.s * 0.75));
    const raw = (0.5 * hueScore + 0.5 * rgbScore) * (0.45 + 0.55 * darknessBoost) * (0.55 + 0.45 * satBoost);

    // Enforce darkOnly crispness threshold
    if (darkOnly && raw < 0.26) return 0;
    return raw;
  }

  /**
   * Main Smooth Continuity-Constrained Auto-Tracer!
   * Returns array of canvas-pixel points [{x, y}, ...] traced cleanly along the curve.
   */
  Vision.traceCurve = function (canvas, opts = {}) {
    const img = getImageData(canvas);
    const { data, width: W, height: H } = img;
    const bg = estimateBgLum(img);

    const f = opts.frame || { left: 0, right: W - 1, top: 0, bottom: H - 1 };
    const pad = opts.framePad != null ? opts.framePad : 1;
    let xMin = Math.max(1, Math.round(f.left + pad));
    let xMax = Math.min(W - 2, Math.round(f.right - pad));
    let yMin = Math.max(1, Math.round(f.top + pad));
    let yMax = Math.min(H - 2, Math.round(f.bottom - pad));

    if (opts.roi) {
      xMin = Math.max(xMin, Math.round(opts.roi.x1));
      xMax = Math.min(xMax, Math.round(opts.roi.x2));
      yMin = Math.max(yMin, Math.round(opts.roi.y1));
      yMax = Math.min(yMax, Math.round(opts.roi.y2));
    }
    if (xMax <= xMin + 4 || yMax <= yMin + 4) return [];

    // Prepare exclusion masks
    const legendMask = opts.autoLegend !== false ? Vision.detectLegendMask(img, f) : null;
    const gridMap = opts.ignoreGrid !== false ? Vision.detectGridMap(img, f, legendMask) : null;

    let userMask = null;
    if (opts.maskCanvas) {
      const mctx = opts.maskCanvas.getContext('2d', { willReadFrequently: true });
      userMask = mctx.getImageData(0, 0, W, H).data;
    }

    const isMasked = (x, y) => {
      if (legendMask && legendMask[y * W + x]) return true;
      if (userMask && userMask[(y * W + x) * 4 + 3] > 32) return true;
      return false;
    };

    const target = typeof opts.color === 'string' ? hexToRgb(opts.color) : (opts.color || { r: 220, g: 0, b: 0 });
    const tHsl = rgbToHsl(target.r, target.g, target.b);
    const isNeutral = tHsl.s < 0.22 && lum(target.r, target.g, target.b) < 120;
    const tol = Math.max(12, Math.min(180, Number(opts.tolerance) || 60));
    const darkOnly = opts.darkOnly !== false;
    const followHidden = opts.followHidden !== false;
    const includeFilled = !!opts.includeFilled;
    const lineStyle = opts.lineStyle || 'any'; // 'any' | 'solid' | 'dashed'
    const allowSteep = opts.allowSteepDrops !== false;
    const gapBridge = Math.max(2, Math.min(50, Number(opts.gapBridge) || 10));
    const maxThick = includeFilled ? (yMax - yMin) : Math.max(10, Math.min(26, Math.round((yMax - yMin) * 0.065)));

    // Precompute target match & generic dark-curve maps inside search ROI
    const rw = xMax - xMin + 1;
    const rh = yMax - yMin + 1;
    const matchMap = new Float32Array(rw * rh);
    const darkMap = new Float32Array(rw * rh);

    for (let y = yMin; y <= yMax; y++) {
      const rg = gridMap ? gridMap.rowGrid[y] : 0;
      for (let x = xMin; x <= xMax; x++) {
        if (isMasked(x, y)) continue;
        const idx = (y * W + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const l = lum(r, g, b);
        const cg = gridMap ? gridMap.colGrid[x] : 0;
        const isGrid = (rg > 0.65 || cg > 0.65);
        const mOff = (y - yMin) * rw + (x - xMin);

        let sc = scorePixel(r, g, b, target, tHsl, bg, tol, darkOnly, isNeutral);
        if (sc > 0 && isNeutral && isGrid) sc *= 0.22; // down-weight dotted grid dots on black curves
        matchMap[mOff] = sc;

        // Generic foreground curve map (used when target curve hides behind another dark curve)
        if (followHidden && l < bg - 48) {
          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          let ds = Math.min(1, (bg - l) / 140) * (sat > 25 ? 1.0 : 0.72);
          if (isGrid && sat < 26) ds *= 0.18;
          darkMap[mOff] = ds;
        }
      }
    }

    // Measure local horizontal continuity for solid vs dashed separation
    function localContinuity(lx, ly) {
      const half = 11;
      let run = 0, gaps = 0, prevOn = false, hits = 0;
      for (let dx = -half; dx <= half; dx++) {
        const xx = lx + dx;
        if (xx < 0 || xx >= rw) continue;
        let on = false;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = ly + dy;
          if (yy >= 0 && yy < rh && matchMap[yy * rw + xx] > 0.18) { on = true; break; }
        }
        if (on) { hits++; if (dx === 0 || prevOn) run++; }
        else if (prevOn) gaps++;
        prevOn = on;
      }
      return { hits: hits / (2 * half + 1), gaps };
    }

    // Extract contiguous vertical runs (candidates) for every column
    const cols = new Array(rw);
    for (let lx = 0; lx < rw; lx++) {
      const cands = [];
      // First pass: pure target-color candidates
      let ly = 0;
      while (ly < rh) {
        if (matchMap[ly * rw + lx] > 0.08) {
          const start = ly;
          let sumW = 0, sumY = 0, peak = 0;
          while (ly < rh && matchMap[ly * rw + lx] > 0.08) {
            const w = matchMap[ly * rw + lx];
            sumW += w * w;
            sumY += (yMin + ly) * w * w;
            if (w > peak) peak = w;
            ly++;
          }
          const end = ly - 1;
          const thick = end - start + 1;
          if (thick <= maxThick) {
            const yCenter = sumY / (sumW || 1);
            const lc = Math.round(yCenter - yMin);
            let styleMul = 1.0;
            if (lineStyle === 'solid') {
              const cont = localContinuity(lx, lc);
              styleMul = cont.hits >= 0.72 ? 1.35 : (cont.hits >= 0.45 ? 0.9 : 0.25);
            } else if (lineStyle === 'dashed') {
              const cont = localContinuity(lx, lc);
              styleMul = (cont.gaps >= 1 && cont.hits < 0.84) ? 1.4 : (cont.hits >= 0.9 ? 0.22 : 0.85);
            }
            cands.push({
              x: xMin + lx,
              y: yCenter,
              yStart: yMin + start,
              yEnd: yMin + end,
              thick,
              score: peak * (0.65 + 0.35 * Math.min(1, sumW / 1.5)) * styleMul,
              isTarget: true
            });
          } else if (allowSteep && thick > maxThick && thick < rh * 0.92) {
            // Confirm strong genuine target-color vertical run (avoid faint overlap spikes!)
            let vHits = 0;
            for (let yy = start; yy <= end; yy++) if (matchMap[yy * rw + lx] > 0.35) vHits++;
            if (vHits / thick >= 0.65) {
              cands.push({
                x: xMin + lx, y: yMin + start + 1, yStart: yMin + start, yEnd: yMin + end,
                thick, score: 0.85, isTarget: true, isVerticalDrop: true
              });
              cands.push({
                x: xMin + lx, y: yMin + end - 1, yStart: yMin + start, yEnd: yMin + end,
                thick, score: 0.85, isTarget: true, isVerticalDrop: true
              });
            }
          }
        } else {
          ly++;
        }
      }

      // Second pass: overlap/hidden foreground dark candidates (lower weight)
      if (followHidden && cands.length < 6) {
        let ly2 = 0;
        while (ly2 < rh) {
          if (darkMap[ly2 * rw + lx] > 0.22) {
            const start = ly2;
            let sumW = 0, sumY = 0, peak = 0;
            while (ly2 < rh && darkMap[ly2 * rw + lx] > 0.22) {
              const w = darkMap[ly2 * rw + lx];
              sumW += w;
              sumY += (yMin + ly2) * w;
              if (w > peak) peak = w;
              ly2++;
            }
            const end = ly2 - 1;
            const thick = end - start + 1;
            if (thick <= Math.min(maxThick, 12)) {
              const yc = sumY / (sumW || 1);
              // Only keep if distinct from already-added target candidates
              if (!cands.some(c => Math.abs(c.y - yc) < 3)) {
                cands.push({
                  x: xMin + lx, y: yc, yStart: yMin + start, yEnd: yMin + end,
                  thick, score: peak * 0.34, isTarget: false
                });
              }
            }
          } else {
            ly2++;
          }
        }
      }
      cols[lx] = cands;
    }

    // Track smoothly with momentum + continuity scoring
    // Helper: trace bidirectionally from a chosen anchor point (used for both seed-click AND auto-start!)
    function traceFromSeed(seedLx, seedY, dir) {
      const out = [];
      let prevY = seedY;
      let velY = 0;
      let missing = 0;
      let targetHits = 0;
      const maxVelJump = Math.max(10, Math.min(45, Number(opts.maxJumpPx) || 26));

      for (let lx = seedLx + dir; lx >= 0 && lx < rw; lx += dir) {
        const cands = cols[lx];
        const predY = prevY + velY;
        const allowedDist = maxVelJump + missing * 2.2;

        let best = null, bestVal = -Infinity;
        for (const c of cands) {
          const dist = Math.abs(c.y - predY);
          const distPrev = Math.abs(c.y - prevY);
          // Only allow jumping onto a vertical drop when previous point is near its TOP or BOTTOM entry!
          const touchesDrop = allowSteep && c.isTarget && c.isVerticalDrop &&
            (Math.abs(prevY - c.yStart) <= 10 || Math.abs(prevY - c.yEnd) <= 10);
          if (!touchesDrop && dist > allowedDist && distPrev > allowedDist) continue;

          // Strongly reward target color & penalize jump + velocity discontinuity
          const jumpPenalty = touchesDrop ? 0.01 : Math.pow(dist / 10, 1.55) * 0.38;
          const velPenalty = touchesDrop ? 0.0 : Math.abs((c.y - prevY) - velY) * 0.032;
          const hiddenPenalty = c.isTarget ? 0 : (missing < 4 ? 0.55 : 0.25);
          const val = c.score * 2.2 - jumpPenalty - velPenalty - hiddenPenalty;

          if (val > bestVal && val > -0.35) {
            bestVal = val;
            best = c;
          }
        }

        if (best) {
          // If touching a vertical drop column, insert both entry and exit along the drop!
          if (best.isVerticalDrop && Math.abs(best.yEnd - best.yStart) > 10) {
            const top = best.yStart + 1, bot = best.yEnd - 1;
            const enter = Math.abs(prevY - top) < Math.abs(prevY - bot) ? top : bot;
            const exit = enter === top ? bot : top;
            out.push({ x: best.x, y: enter, isTarget: true });
            out.push({ x: best.x, y: exit, isTarget: true });
            prevY = exit;
            velY = 0;
          } else {
            out.push({ x: best.x, y: best.y, isTarget: best.isTarget });
            const stepY = best.y - prevY;
            // Smoothly update velocity estimate (clamped so noise doesn't spin tangent)
            const denom = Math.max(1, missing + 1);
            const measVel = Math.max(-12, Math.min(12, stepY / denom));
            velY = velY * 0.55 + measVel * 0.45;
            prevY = best.y;
          }
          missing = 0;
          if (best.isTarget) targetHits++;
        } else {
          missing++;
          velY *= 0.88; // gently damp velocity during gaps
          if (missing > gapBridge) break;
        }
      }
      return { pts: out, targetHits };
    }

    let rawPath = [];

    if (opts.seedPt) {
      // Seed-guided mode: snap seed to nearest matching pixel & trace both left and right
      const sLx = Math.max(0, Math.min(rw - 1, Math.round(opts.seedPt.x - xMin)));
      let sY = opts.seedPt.y;
      let bestC = null, bd = 20;
      for (let d = -4; d <= 4; d++) {
        const lx = sLx + d;
        if (lx < 0 || lx >= rw) continue;
        for (const c of cols[lx]) {
          const dist = Math.hypot(d, c.y - sY);
          if (c.isTarget && dist < bd) { bd = dist; bestC = c; }
        }
      }
      const startX = bestC ? bestC.x : opts.seedPt.x;
      const startY = bestC ? bestC.y : opts.seedPt.y;
      const startLx = Math.round(startX - xMin);
      const left = traceFromSeed(startLx, startY, -1).pts.reverse();
      const right = traceFromSeed(startLx, startY, +1).pts;
      rawPath = [...left, { x: startX, y: startY, isTarget: true }, ...right];
    } else {
      // Automatic multi-seed consensus: scan densely so narrow separated segments (e.g. black curve on right) are always found!
      const seedCols = [];
      const seedStep = Math.max(1, Math.floor(rw / 80));
      for (let lx = 0; lx < rw; lx += seedStep) {
        const targets = cols[lx].filter(c => c.isTarget && c.score > 0.25 && !c.isVerticalDrop);
        if (!targets.length) continue;
        targets.sort((a, b) => b.score - a.score);
        seedCols.push({ lx, y: targets[0].y, score: targets[0].score * (targets.length === 1 ? 1.35 : 1.0) });
      }
      seedCols.sort((a, b) => b.score - a.score);
      // Sample top seeds plus spread across left/middle/right thirds
      const trySeeds = seedCols.slice(0, 18);

      let bestScore = -1;
      for (const sd of trySeeds) {
        const left = traceFromSeed(sd.lx, sd.y, -1);
        const right = traceFromSeed(sd.lx, sd.y, +1);
        const pts = [...left.pts.reverse(), { x: xMin + sd.lx, y: sd.y, isTarget: true }, ...right.pts];
        const tCount = left.targetHits + right.targetHits + 1;
        const span = pts.length > 1 ? (pts[pts.length - 1].x - pts[0].x) : 0;
        const quality = tCount * 1.4 + span * 0.4;
        if (quality > bestScore) {
          bestScore = quality;
          rawPath = pts;
        }
      }
    }

    if (rawPath.length < 2) return [];

    // Trim trailing overlap-only segments at both ends unless target color reappears
    let startIdx = 0, endIdx = rawPath.length - 1;
    while (startIdx < endIdx && !rawPath[startIdx].isTarget) startIdx++;
    while (endIdx > startIdx && !rawPath[endIdx].isTarget) endIdx--;
    if (startIdx > 0 && followHidden && startIdx < 80) startIdx = 0; // keep shared initial slope!
    rawPath = rawPath.slice(startIdx, endIdx + 1).map(p => ({ x: p.x, y: p.y }));

    // Ensure sorted X for monotonic cleanup, preserving intentional vertical drops
    rawPath.sort((a, b) => a.x - b.x);

    // Step 1: Suppress isolated 1-pixel noise jumps (keeps genuine steep drops!)
    const spikeFree = CL.Analysis.suppressSpikes(rawPath, opts.spikeThreshold || 2.8);

    // Step 2: Smooth curve (Savitzky-Golay / Gaussian) — never lets jagged noise survive!
    const smoothAmt = opts.smoothness != null ? Number(opts.smoothness) : 3;
    let smoothed = smoothAmt > 0 ? CL.Analysis.smooth(spikeFree, opts.smoothMethod || 'savgol', smoothAmt) : spikeFree;

    // Step 3: Obey Fixed X-axis if primaryValues provided!
    if (opts.fixedAxis === 'x' && opts.primaryValues && opts.primaryValues.length >= 2 && opts.cal && opts.cal.length >= 4) {
      const snapped = [];
      for (const pxVal of opts.primaryValues) {
        const py = CL.Analysis.interpAtX(smoothed, pxVal);
        if (Number.isFinite(py)) snapped.push({ x: pxVal, y: py });
      }
      if (snapped.length >= 2) return snapped;
    }

    // Step 4: Resample to requested point count
    const nPts = Math.max(2, Math.round(Number(opts.pointCount) || 80));
    if (smoothed.length > nPts || opts.forceResample) {
      const sampleMode = opts.sampleMode || 'smart';
      if (sampleMode === 'uniformX') return CL.Analysis.resampleByX(smoothed, nPts);
      if (sampleMode === 'uniformLen') return CL.Analysis.resampleByArcLength(smoothed, nPts);
      return CL.Analysis.resampleSmart(smoothed, nPts);
    }

    return smoothed;
  };

  /**
   * Snap a single point (px, py) to the nearest dark/matching curve pixel within radius.
   */
  Vision.snapPointToCurve = function (canvas, pt, opts = {}) {
    const img = getImageData(canvas);
    const { data, width: W, height: H } = img;
    const bg = estimateBgLum(img);
    const rad = Math.max(2, Math.min(50, Number(opts.radius) || 12));
    const target = typeof opts.color === 'string' ? hexToRgb(opts.color) : (opts.color || { r: 0, g: 0, b: 0 });
    const tHsl = rgbToHsl(target.r, target.g, target.b);
    const isNeutral = tHsl.s < 0.22 && lum(target.r, target.g, target.b) < 120;
    const tol = Number(opts.tolerance) || 75;

    let bestScore = -1, bx = pt.x, by = pt.y;
    const x0 = Math.max(0, Math.round(pt.x - rad)), x1 = Math.min(W - 1, Math.round(pt.x + rad));
    const y0 = Math.max(0, Math.round(pt.y - rad)), y1 = Math.min(H - 1, Math.round(pt.y + rad));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - pt.x, y - pt.y);
        if (d > rad) continue;
        const i = (y * W + x) * 4;
        let sc = scorePixel(data[i], data[i + 1], data[i + 2], target, tHsl, bg, tol, false, isNeutral);
        if (sc <= 0 && lum(data[i], data[i + 1], data[i + 2]) < bg - 55) {
          sc = 0.25 * (1 - lum(data[i], data[i + 1], data[i + 2]) / 255);
        }
        const weighted = sc * (1 - 0.35 * (d / rad));
        if (weighted > bestScore) { bestScore = weighted; bx = x; by = y; }
      }
    }
    return bestScore > 0.08 ? { x: bx, y: by } : pt;
  };

  /**
   * Automatic Vertical / Horizontal Bar Chart detector.
   */
  Vision.detectBars = function (canvas, opts = {}) {
    const img = getImageData(canvas);
    const { data, width: W, height: H } = img;
    const bg = estimateBgLum(img);
    const f = opts.frame || { left: 0, right: W - 1, top: 0, bottom: H - 1 };
    const horiz = opts.orientation === 'barh';
    const target = typeof opts.color === 'string' ? hexToRgb(opts.color) : { r: 30, g: 100, b: 220 };
    const tHsl = rgbToHsl(target.r, target.g, target.b);
    const isNeutral = tHsl.s < 0.22;
    const tol = Number(opts.tolerance) || 65;

    const L = Math.max(0, Math.round(f.left + 2)), R = Math.min(W - 1, Math.round(f.right - 2));
    const T = Math.max(0, Math.round(f.top + 2)), B = Math.min(H - 1, Math.round(f.bottom - 2));

    const matchAt = (x, y) => {
      if (opts.roi && (x < opts.roi.x1 || x > opts.roi.x2 || y < opts.roi.y1 || y > opts.roi.y2)) return false;
      const i = (y * W + x) * 4;
      return scorePixel(data[i], data[i + 1], data[i + 2], target, tHsl, bg, tol, false, isNeutral) > 0.2;
    };

    const bars = [];
    if (!horiz) {
      // Vertical bars: scan columns for contiguous solid color runs above baseline
      let inBar = false, bx0 = 0, topYs = [];
      for (let x = L; x <= R + 1; x++) {
        let top = -1, hits = 0;
        if (x <= R) {
          for (let y = T; y <= B; y++) {
            if (matchAt(x, y)) { if (top < 0) top = y; hits++; }
          }
        }
        if (hits >= 3) {
          if (!inBar) { inBar = true; bx0 = x; topYs = []; }
          topYs.push(top);
        } else if (inBar) {
          if (x - bx0 >= 3) {
            topYs.sort((a, b) => a - b);
            const medTop = topYs[Math.floor(topYs.length * 0.5)];
            bars.push({ x: (bx0 + x - 1) * 0.5, y: medTop });
          }
          inBar = false;
        }
      }
    } else {
      // Horizontal bars: scan rows for rightmost extent
      let inBar = false, by0 = 0, rightXs = [];
      for (let y = T; y <= B + 1; y++) {
        let right = -1, hits = 0;
        if (y <= B) {
          for (let x = R; x >= L; x--) {
            if (matchAt(x, y)) { if (right < 0) right = x; hits++; }
          }
        }
        if (hits >= 3) {
          if (!inBar) { inBar = true; by0 = y; rightXs = []; }
          rightXs.push(right);
        } else if (inBar) {
          if (y - by0 >= 3) {
            rightXs.sort((a, b) => a - b);
            const medR = rightXs[Math.floor(rightXs.length * 0.5)];
            bars.push({ x: medR, y: (by0 + y - 1) * 0.5 });
          }
          inBar = false;
        }
      }
    }
    return bars;
  };

  /** Utility color helpers exposed for UI */
  Vision.hexToRgb = hexToRgb;
  Vision.rgbToHex = rgbToHex;

  CL.Vision = Vision;
})(window.TraceLab = window.TraceLab || {});
