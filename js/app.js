/* TraceLab — Main Controller: State, Canvas Renderer, Photoshop Tools, Auto-Trace UI */
(function (CL) {
  'use strict';

  const $ = id => document.getElementById(id);
  const PALETTE = ['#2563eb', '#e11d48', '#059669', '#d97706', '#7c3aed', '#0891b2', '#ea580c', '#1e293b'];
  const GRAPH_MODES = [
    { id: 'xy', label: '2D XY Plot', icon: 'i-axes' },
    { id: 'barv', label: 'Vertical Bar', icon: 'i-vbar' },
    { id: 'barh', label: 'Horizontal Bar', icon: 'i-hbar' },
    { id: 'pie', label: 'Pie / Doughnut', icon: 'i-pie' },
    { id: 'polar', label: 'Polar Plot', icon: 'i-polar' },
    { id: 'tern', label: 'Ternary Diagram', icon: 'i-tern' },
    { id: 'map', label: 'Map Scale', icon: 'i-map' },
    { id: 'dist', label: 'Distance', icon: 'i-dist' },
    { id: 'angle', label: 'Angle', icon: 'i-angle' },
    { id: 'area', label: 'Polygon Area', icon: 'i-area' }
  ];

  const TOOL_META = {
    select: { name: 'Select & Move', key: 'V' },
    lasso: { name: 'Lasso Select', key: 'L' },
    cal: { name: 'Calibrate Axes', key: 'X' },
    add: { name: 'Add Points', key: 'A' },
    edit: { name: 'Edit Node', key: 'E' },
    pen: { name: 'Pen Curve Fill', key: 'P' },
    wand: { name: 'Magic Trace Wand', key: 'W' },
    redraw: { name: 'Redraw Stretch', key: 'B' },
    smoothb: { name: 'Smooth Brush', key: 'S' },
    magnet: { name: 'Magnet Snap', key: 'M' },
    del: { name: 'Eraser', key: 'D' },
    pick: { name: 'Eyedropper', key: 'I' },
    mask: { name: 'Mask Brush', key: 'K' },
    roi: { name: 'Trace Region (ROI)', key: 'R' },
    crop: { name: 'Crop Image', key: 'C' },
    hand: { name: 'Hand / Pan', key: 'H' }
  };

  // ---- Application State ----
  const S = {
    mode: 'xy',
    tool: 'select',
    panel: 'axes',
    imgCanvas: null,   // working edited canvas
    origCanvas: null,  // untouched original canvas
    maskCanvas: null,  // user exclusion mask overlay
    imgOpacity: 1,
    showOverlay: true,
    showRefGuides: true,
    showAxisLabels: true,
    zoom: 1,
    panX: 0,
    panY: 0,
    cal: [],           // [{x,y}...] X1, X2, Y1, Y2
    calStep: 0,
    frame: null,       // {left,right,top,bottom} detected plot frame
    xTicks: [],
    yTicks: [],
    calOpts: { sharedOrigin: true, parallelX: true, parallelY: true, useTicks: true },
    datasets: [
      { id: uid(), name: 'Series 1', color: PALETTE[0], style: 'solid', pts: [], visible: true, locked: false, follow: true, exportOn: true }
    ],
    activeDS: 0,
    primaryDS: 0,
    lockAxis: 'x',     // 'none' | 'x' | 'y'
    selected: new Set(),
    lastSelRow: -1,
    clipboardPts: [],  // cross-dataset point clipboard (stored in data coords + pixel coords)
    penAnchors: [],    // temporary clicks for Pen Curve Fill
    roi: null,         // {x1,y1,x2,y2}
    cropBox: null,     // {x1,y1,x2,y2}
    brushSize: 18,
    brushStrength: 2,
    smoothPasses: 1,
    smoothLockEnds: true,
    snapLive: false,
    snapRadius: 14,
    magnetStrength: 100,
    magnetTol: 75,
    redrawSmooth: 1.5,
    redrawSpacing: 8,
    redrawSnap: false,
    delMode: 'brush',
    maskMode: 'paint',
    maskOpacity: 0.35,
    pickSize: 3,
    penJoin: true,
    traceJoin: true,
    spaceDown: false,
    history: [],
    redoStack: [],
    paletteChips: [],
    hoverPt: null,
    mouseCanvas: null,
    mouseScreen: null,
    drag: null,
    marquee: null,
    lassoPts: [],
    redrawPts: [],
    fitResult: null,
    imgName: 'plot'
  };

  function uid() { return Math.random().toString(36).slice(2, 9); }

  const cv = $('mainCanvas'), ctx = cv.getContext('2d');
  const lp = $('loupe'), lctx = lp.getContext('2d');
  const mc = $('miniChart'), mctx = mc.getContext('2d');

  // ---- Helpers ----
  const active = () => S.datasets[S.activeDS] || S.datasets[0];
  const primary = () => S.datasets[S.primaryDS] || S.datasets[0];

  function getCfg() {
    return {
      x1: $('valX1').value, x2: $('valX2').value,
      y1: $('valY1').value, y2: $('valY2').value,
      scaleX: $('scaleX').value, scaleY: $('scaleY').value,
      mapLen: $('mapLen').value, mapUnit: $('mapUnit').value,
      polarR: $('polarR').value, polarTheta: $('polarTheta').value,
      polarUnit: $('polarUnit').value, polarDir: $('polarDir').value,
      ternTotal: $('ternTotal').value, ternA: $('ternA').value, ternB: $('ternB').value, ternC: $('ternC').value,
      pieTotal: $('pieTotal').value, pieDir: $('pieDir').value, pieClose: $('pieClose').checked
    };
  }

  function isFollower(ds) {
    return S.mode === 'xy' && S.lockAxis !== 'none' && ds !== primary() && ds.follow !== false && primary().pts.length > 0;
  }

  /** Enforce Fixed X (or Fixed Y) axis constraint on a point when active dataset follows Primary */
  function constrainPoint(pt, ds = active()) {
    if (!isFollower(ds)) return { x: pt.x, y: pt.y };
    const pPts = primary().pts;
    if (S.lockAxis === 'x') {
      // Snap strictly to nearest X value of Primary dataset
      let bestX = pPts[0].x, bd = Math.abs(pt.x - bestX);
      for (const pp of pPts) {
        const d = Math.abs(pt.x - pp.x);
        if (d < bd) { bd = d; bestX = pp.x; }
      }
      return { x: bestX, y: pt.y };
    } else if (S.lockAxis === 'y') {
      let bestY = pPts[0].y, bd = Math.abs(pt.y - bestY);
      for (const pp of pPts) {
        const d = Math.abs(pt.y - pp.y);
        if (d < bd) { bd = d; bestY = pp.y; }
      }
      return { x: pt.x, y: bestY };
    }
    return { x: pt.x, y: pt.y };
  }

  /** Upsert point respecting fixed axis (replaces existing point at same locked X/Y slot) */
  function addPointRespectingLock(ds, rawPt) {
    const p = constrainPoint(rawPt, ds);
    if (isFollower(ds)) {
      const idx = ds.pts.findIndex(q => S.lockAxis === 'x' ? Math.abs(q.x - p.x) < 0.01 : Math.abs(q.y - p.y) < 0.01);
      if (idx >= 0) { ds.pts[idx] = p; return idx; }
    }
    ds.pts.push(p);
    if (S.mode === 'xy') ds.pts.sort((a, b) => a.x - b.x);
    return ds.pts.indexOf(p);
  }

  /**
   * Merge new points into an existing dataset without erasing prior points.
   * Deduplicates near-identical points (or locked X/Y slots) and keeps XY sorted.
   */
  function mergePointsInto(ds, newPts, opts = {}) {
    if (!newPts || !newPts.length) return { added: 0, total: ds.pts.length };
    const replace = !!opts.replace;
    const minDist = opts.minDist != null ? opts.minDist : 1.2;
    if (replace || !ds.pts.length) {
      ds.pts = newPts.map(p => ({ x: p.x, y: p.y }));
      if (S.mode === 'xy') ds.pts.sort((a, b) => a.x - b.x);
      return { added: ds.pts.length, total: ds.pts.length };
    }
    const merged = ds.pts.map(p => ({ x: p.x, y: p.y }));
    const followLock = isFollower(ds);
    let added = 0;
    for (const raw of newPts) {
      const p = constrainPoint(raw, ds);
      const dupIdx = merged.findIndex(q =>
        followLock
          ? (S.lockAxis === 'x' ? Math.abs(q.x - p.x) < 0.05 : Math.abs(q.y - p.y) < 0.05)
          : Math.hypot(q.x - p.x, q.y - p.y) < minDist
      );
      if (dupIdx >= 0) {
        merged[dupIdx] = p;
      } else {
        merged.push(p);
        added++;
      }
    }
    if (S.mode === 'xy') merged.sort((a, b) => a.x - b.x);
    ds.pts = merged;
    return { added, total: ds.pts.length };
  }

  function screenToImg(sx, sy) {
    return { x: (sx - S.panX) / S.zoom, y: (sy - S.panY) / S.zoom };
  }
  function imgToScreen(ix, iy) {
    return { x: ix * S.zoom + S.panX, y: iy * S.zoom + S.panY };
  }

  function toast(msg, ms = 2200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), ms);
  }

  function setStatus(msg) { $('status-msg').textContent = msg; }

  // ---- Undo / Redo ----
  function pushHistory() {
    S.history.push(JSON.stringify({
      datasets: S.datasets,
      cal: S.cal,
      activeDS: S.activeDS,
      primaryDS: S.primaryDS,
      lockAxis: S.lockAxis
    }));
    if (S.history.length > 80) S.history.shift();
    S.redoStack = [];
    updateUndoUI();
  }
  function restoreSnap(str) {
    const o = JSON.parse(str);
    S.datasets = o.datasets;
    S.cal = o.cal;
    S.activeDS = Math.min(o.activeDS, S.datasets.length - 1);
    S.primaryDS = Math.min(o.primaryDS, S.datasets.length - 1);
    S.lockAxis = o.lockAxis || 'x';
    S.selected.clear();
    S.lastSelRow = -1;
    renderAll();
  }
  function undo() {
    if (!S.history.length) return;
    S.redoStack.push(JSON.stringify({ datasets: S.datasets, cal: S.cal, activeDS: S.activeDS, primaryDS: S.primaryDS, lockAxis: S.lockAxis }));
    restoreSnap(S.history.pop());
    updateUndoUI();
    toast('Undid last action', 1100);
  }
  function redo() {
    if (!S.redoStack.length) return;
    S.history.push(JSON.stringify({ datasets: S.datasets, cal: S.cal, activeDS: S.activeDS, primaryDS: S.primaryDS, lockAxis: S.lockAxis }));
    restoreSnap(S.redoStack.pop());
    updateUndoUI();
    toast('Redid action', 1100);
  }
  function updateUndoUI() {
    $('btnUndo').disabled = !S.history.length;
    $('btnRedo').disabled = !S.redoStack.length;
  }

  // ---- Resize & Viewport Fit ----
  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const rect = cv.parentElement.getBoundingClientRect();
    cv.width = Math.max(1, Math.round(rect.width * dpr));
    cv.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderCanvas();
  }
  window.addEventListener('resize', resizeCanvas);

  function fitImage() {
    if (!S.imgCanvas) return;
    const rect = cv.parentElement.getBoundingClientRect();
    const pad = 42;
    const zx = (rect.width - pad * 2) / S.imgCanvas.width;
    const zy = (rect.height - pad * 2) / S.imgCanvas.height;
    S.zoom = Math.max(0.1, Math.min(8, Math.min(zx, zy)));
    S.panX = (rect.width - S.imgCanvas.width * S.zoom) * 0.5;
    S.panY = (rect.height - S.imgCanvas.height * S.zoom) * 0.5;
    $('zoomPct').textContent = Math.round(S.zoom * 100) + '%';
    renderCanvas();
  }

  function zoomBy(factor, centerX, centerY) {
    if (!S.imgCanvas) return;
    const rect = cv.parentElement.getBoundingClientRect();
    const cx = centerX != null ? centerX : rect.width * 0.5;
    const cy = centerY != null ? centerY : rect.height * 0.5;
    const before = screenToImg(cx, cy);
    S.zoom = Math.max(0.12, Math.min(24, S.zoom * factor));
    S.panX = cx - before.x * S.zoom;
    S.panY = cy - before.y * S.zoom;
    $('zoomPct').textContent = Math.round(S.zoom * 100) + '%';
    renderCanvas();
  }

  // ---- Image Loading & Auto-Calibration on Open ----
  function loadImageSrc(src, filename = 'plot') {
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth || img.width || 800;
      let h = img.naturalHeight || img.height || 600;
      // Upscale tiny vector SVGs cleanly
      const scale = /^data:image\/svg/.test(src) && w < 1000 ? 1200 / w : 1;
      const c = document.createElement('canvas');
      c.width = Math.round(w * scale);
      c.height = Math.round(h * scale);
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);

      S.origCanvas = cloneCanvas(c);
      S.imgName = filename.replace(/\.[^.]+$/, '') || 'plot';
      setWorkingImage(c, true);
    };
    img.onerror = () => toast('Could not load image file.');
    img.src = src;
  }

  function cloneCanvas(src) {
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0);
    return c;
  }

  function setWorkingImage(c, autoCal = false) {
    S.imgCanvas = c;
    S.maskCanvas = document.createElement('canvas');
    S.maskCanvas.width = c.width;
    S.maskCanvas.height = c.height;
    S.roi = null;
    S.cropBox = null;
    S.penAnchors = [];
    S.selected.clear();
    S.history = [];
    S.redoStack = [];
    S.datasets.forEach(d => d.pts = []);
    S.cal = [];
    S.frame = null;
    S.xTicks = []; S.yTicks = [];
    $('dropzone').style.display = 'none';
    $('stImgDim').textContent = `${c.width} × ${c.height} px`;
    resizeCanvas();
    fitImage();

    if (autoCal && S.mode === 'xy') {
      runAutoDetectAxes(true);
      scanPaletteColors(true);
    }
    renderAll();
  }

  function runAutoDetectAxes(silent = false) {
    if (!S.imgCanvas) return toast('Open an image first.');
    const res = CL.Vision.detectAxes(S.imgCanvas, {
      useTicks: $('optUseTicks').checked,
      ySide: $('ySide').value,
      targetColor: active().color
    });
    S.frame = res.frame;
    S.xTicks = res.xTicks || [];
    S.yTicks = res.yTicks || [];
    S.cal = res.cal;

    // Respect user calibration toggles softly after auto-detect
    if (S.calOpts.sharedOrigin) {
      // Only snap origin together if detected X1 and Y1 are reasonably close
      if (Math.hypot(S.cal[0].x - S.cal[2].x, S.cal[0].y - S.cal[2].y) < 18) {
        S.cal = CL.Math.applyCalibrationConstraints(S.cal, 0, S.calOpts);
      }
    } else {
      S.cal = CL.Math.applyCalibrationConstraints(S.cal, 0, { ...S.calOpts, sharedOrigin: false });
    }

    const banner = $('cal-banner');
    $('calBannerText').textContent = res.detected
      ? `Axes auto-detected (${res.hasTop && res.hasRight ? 'boxed' : 'open'}${res.dualColor ? ' · dual Y' : ''}, ${S.xTicks.length} X / ${S.yTicks.length} Y ticks). Verify values in Axes panel.`
      : 'Approximate frame placed — drag X1, X2, Y1, Y2 markers to align.';
    banner.style.display = 'flex';
    clearTimeout(runAutoDetectAxes._bt);
    runAutoDetectAxes._bt = setTimeout(() => banner.style.display = 'none', 6500);

    if (!silent) toast(res.detected ? 'Axes auto-detected & aligned!' : 'Fallback frame placed — drag to adjust');
    setStatus(res.detected ? 'Axes calibrated automatically. Enter axis numbers, then Auto-Trace or pick a tool.' : 'Drag X1, X2, Y1, Y2 markers onto your plot axes.');
    renderAll();
  }

  function scanPaletteColors(silent = false) {
    if (!S.imgCanvas) return;
    S.paletteChips = CL.Vision.detectPalette(S.imgCanvas, S.frame, { autoLegend: $('trNoLegend').checked, maxColors: 8 });
    const wrap = $('paletteChips');
    wrap.innerHTML = '';
    if (!S.paletteChips.length) {
      wrap.innerHTML = '<span class="hint">No vivid colors found — use Eyedropper (I).</span>';
      return;
    }
    S.paletteChips.forEach(ch => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip' + (ch.hex.toLowerCase() === $('trColor').value.toLowerCase() ? ' on' : '');
      btn.dataset.tip = ch.isNeutral ? 'Dark / Black Curve' : 'Detected Curve Color';
      btn.dataset.desc = `${ch.hex.toUpperCase()} · ${ch.count} px inside plot frame. Click to select for tracing.`;
      btn.innerHTML = `<span class="chip-dot" style="background:${ch.hex}"></span>${ch.isNeutral ? 'Black' : ch.hex.toUpperCase()}`;
      btn.onclick = () => {
        $('trColor').value = ch.hex;
        active().color = ch.hex;
        wrap.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
        btn.classList.add('on');
        renderAll();
      };
      wrap.appendChild(btn);
    });
    if (!silent) toast(`Found ${S.paletteChips.length} dominant curve color(s)`);
  }

  // ---- Auto-Trace Execution ----
  function traceIntoDataset(ds, seedPt = null) {
    if (!S.imgCanvas) return toast('Open a plot image first.');
    pushHistory();

    // Update name/color from Auto-Trace panel if tracing active
    const targetHex = seedPt ? sampleColorHex(seedPt.x, seedPt.y) : $('trColor').value;
    if (ds === active() && !seedPt && $('trName').value.trim()) ds.name = $('trName').value.trim();
    ds.color = targetHex;
    $('trColor').value = targetHex;
    const styleVal = $('trStyle').value;
    ds.style = styleVal === 'dashed' ? 'dashed' : 'solid';

    const followLock = isFollower(ds);
    const pts = CL.Vision.traceCurve(S.imgCanvas, {
      frame: S.frame || CL.Math.getCalBounds(S.cal),
      color: targetHex,
      tolerance: Number($('trTol').value) || 62,
      lineStyle: styleVal,
      darkOnly: $('trDarkOnly').checked,
      followHidden: $('trOverlap').checked,
      allowSteepDrops: $('trSteep').checked,
      autoLegend: $('trNoLegend').checked,
      ignoreGrid: $('trNoGrid').checked,
      includeFilled: $('trFilled').checked,
      smoothness: Number($('trSmooth').value),
      gapBridge: Number($('trGap').value) || 12,
      pointCount: Number($('trCount').value) || 80,
      fixedAxis: followLock ? S.lockAxis : 'none',
      primaryValues: followLock && S.lockAxis === 'x' ? primary().pts.map(p => p.x) : null,
      cal: S.cal,
      cfg: getCfg(),
      maskCanvas: S.maskCanvas,
      roi: S.roi,
      seedPt
    });

    if (pts.length < 2) {
      toast('No clear dark curve matched that color. Try widening Tolerance or using Eyedropper (I).', 3200);
      return false;
    }
    const prevLen = ds.pts.length;
    const res = mergePointsInto(ds, pts, { replace: !S.traceJoin });
    S.selected.clear();
    if (!S.traceJoin || !prevLen) {
      toast(`Traced "${ds.name}" — ${res.total} smooth points`);
      setStatus(`Auto-traced ${res.total} smooth points for "${ds.name}" (${targetHex.toUpperCase()}).`);
    } else {
      toast(`Joined +${res.added} traced points (${res.total} total)`);
      setStatus(`Joined ${res.added} new traced points into "${ds.name}" (${res.total} total).`);
    }
    renderAll();
    return true;
  }

  function traceAllColors() {
    if (!S.imgCanvas) return toast('Open a plot image first.');
    scanPaletteColors(true);
    if (!S.paletteChips.length) return toast('No distinct curve colors detected.');
    pushHistory();

    const colors = S.paletteChips.slice(0, 6);
    S.datasets = [];
    colors.forEach((ch, idx) => {
      const ds = {
        id: uid(),
        name: ch.isNeutral ? `Black Series` : `Series ${idx + 1}`,
        color: ch.hex,
        style: 'solid',
        pts: [],
        visible: true,
        locked: false,
        follow: true,
        exportOn: true
      };
      const followLock = idx > 0 && S.lockAxis !== 'none' && S.datasets[0].pts.length >= 2;
      const pts = CL.Vision.traceCurve(S.imgCanvas, {
        frame: S.frame || CL.Math.getCalBounds(S.cal),
        color: ch.hex,
        tolerance: Number($('trTol').value) || 62,
        darkOnly: $('trDarkOnly').checked,
        followHidden: $('trOverlap').checked,
        allowSteepDrops: $('trSteep').checked,
        autoLegend: $('trNoLegend').checked,
        ignoreGrid: $('trNoGrid').checked,
        includeFilled: $('trFilled').checked,
        smoothness: Number($('trSmooth').value),
        gapBridge: Number($('trGap').value) || 12,
        pointCount: Number($('trCount').value) || 80,
        fixedAxis: followLock ? S.lockAxis : 'none',
        primaryValues: followLock && S.lockAxis === 'x' ? S.datasets[0].pts.map(p => p.x) : null,
        cal: S.cal,
        maskCanvas: S.maskCanvas,
        roi: S.roi
      });
      if (pts.length >= 3) {
        ds.pts = pts;
        S.datasets.push(ds);
      }
    });
    if (!S.datasets.length) {
      S.datasets = [{ id: uid(), name: 'Series 1', color: PALETTE[0], style: 'solid', pts: [], visible: true, locked: false, follow: true, exportOn: true }];
      toast('Could not auto-trace curves — adjust tolerance or pick colors manually.');
    } else {
      S.activeDS = 0;
      S.primaryDS = 0;
      toast(`Auto-traced ${S.datasets.length} curves cleanly!`);
      setStatus(`Auto-traced ${S.datasets.length} series. Primary X guides enabled at 20% opacity.`);
    }
    renderAll();
  }

  function sampleColorHex(ix, iy, sampleSize = S.pickSize || 3) {
    if (!S.imgCanvas) return '#000000';
    const g = S.imgCanvas.getContext('2d', { willReadFrequently: true });
    const half = Math.floor((sampleSize - 1) / 2);
    if (half <= 0) {
      const x = Math.max(0, Math.min(S.imgCanvas.width - 1, Math.round(ix)));
      const y = Math.max(0, Math.min(S.imgCanvas.height - 1, Math.round(iy)));
      const d = g.getImageData(x, y, 1, 1).data;
      return CL.Vision.rgbToHex(d[0], d[1], d[2]);
    }
    // Sample darkest vivid pixel in window so antialiased edges don't give pale colors!
    const x0 = Math.max(0, Math.round(ix) - half), y0 = Math.max(0, Math.round(iy) - half);
    const x1 = Math.min(S.imgCanvas.width - 1, Math.round(ix) + half);
    const y1 = Math.min(S.imgCanvas.height - 1, Math.round(iy) + half);
    let best = null, bestScore = -1;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = g.getImageData(x, y, 1, 1).data;
        const sat = Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]);
        const lum = 0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2];
        const sc = (255 - lum) + sat * 0.9;
        if (sc > bestScore) { bestScore = sc; best = d; }
      }
    }
    return best ? CL.Vision.rgbToHex(best[0], best[1], best[2]) : '#000000';
  }

  // ---- Fixed Axis Sync ----
  function syncFollowersToPrimary() {
    if (S.mode !== 'xy' || S.lockAxis === 'none') return;
    const pPts = primary().pts;
    if (!pPts.length) return toast('Add or trace points in the Primary dataset first.');
    pushHistory();
    let count = 0;
    S.datasets.forEach(ds => {
      if (ds === primary() || ds.follow === false || ds.pts.length < 2) return;
      const out = [];
      if (S.lockAxis === 'x') {
        for (const pp of pPts) {
          const y = CL.Analysis.interpAtX(ds.pts, pp.x);
          if (Number.isFinite(y)) out.push({ x: pp.x, y });
        }
      } else {
        for (const pp of pPts) {
          const x = CL.Analysis.interpAtY(ds.pts, pp.y);
          if (Number.isFinite(x)) out.push({ x, y: pp.y });
        }
      }
      if (out.length) { ds.pts = out; count++; }
    });
    toast(count ? `Synced ${count} dataset(s) to Primary ${S.lockAxis.toUpperCase()}` : 'No overlapping follower curves to sync');
    renderAll();
  }

  // ---- Tool & Panel Switching ----
  function setTool(t) {
    S.tool = t;
    document.querySelectorAll('#rail .ibtn[data-tool]').forEach(b => b.classList.toggle('solid-on', b.dataset.tool === t));
    document.querySelectorAll('[data-tool-btn]').forEach(b => b.classList.toggle('on', b.dataset.toolBtn === t));
    const curMap = { hand: 'grab', pick: 'crosshair', add: 'crosshair', wand: 'cell', mask: 'none', smoothb: 'none', magnet: 'none', del: 'crosshair', select: 'default', edit: 'default' };
    cv.style.cursor = curMap[t] || 'crosshair';
    renderOptionsBar();
    renderCanvas();
  }

  function setPanel(p, ensureOpen = false) {
    S.panel = p;
    if (ensureOpen && $('panel-wrap').classList.contains('collapsed')) {
      $('panel-wrap').classList.remove('collapsed');
      $('btnToggleInsp').classList.add('on');
      resizeCanvas();
    }
    document.querySelectorAll('.ptab').forEach(b => b.classList.toggle('on', b.dataset.panel === p));
    document.querySelectorAll('#panel .pn').forEach(el => el.hidden = el.dataset.p !== p);
    if (p === 'export') updateExportPreview();
    if (p === 'trace' && S.imgCanvas && !S.paletteChips.length) scanPaletteColors(true);
  }

  // ---- Focused Modal Helpers (Blur Background, Only Popup Focused) ----
  function syncModalBlur() {
    const anyOpen = ($('shortcutsDlg') && $('shortcutsDlg').open) || ($('allPlotDlg') && $('allPlotDlg').open);
    $('app-shell').classList.toggle('modal-blur', anyOpen);
  }
  function openModal(dlg) {
    if (!dlg) return;
    if (!dlg.open) {
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    }
    syncModalBlur();
  }
  function closeModal(dlg) {
    if (!dlg) return;
    if (dlg.open) {
      if (dlg.close) dlg.close(); else dlg.removeAttribute('open');
    }
    syncModalBlur();
  }

  function toggleDataDock() {
    const col = $('data-pane').classList.toggle('collapsed');
    $('btnToggleData').classList.toggle('on', !col);
    resizeCanvas();
  }
  function toggleInspDock() {
    const col = $('panel-wrap').classList.toggle('collapsed');
    $('btnToggleInsp').classList.toggle('on', !col);
    resizeCanvas();
  }
  function toggleZenCanvas() {
    const bothOpen = !$('data-pane').classList.contains('collapsed') || !$('panel-wrap').classList.contains('collapsed');
    $('data-pane').classList.toggle('collapsed', bothOpen);
    $('panel-wrap').classList.toggle('collapsed', bothOpen);
    $('btnToggleData').classList.toggle('on', !bothOpen);
    $('btnToggleInsp').classList.toggle('on', !bothOpen);
    resizeCanvas();
    toast(bothOpen ? 'Focus canvas (press \\ to restore docks)' : 'Restored workspace docks', 1400);
  }

  function setGraphMode(m) {
    S.mode = m;
    const meta = GRAPH_MODES.find(g => g.id === m) || GRAPH_MODES[0];
    $('typeLbl').textContent = meta.label;
    $('typeIco').innerHTML = `<use href="#${meta.icon}"/>`;
    document.querySelectorAll('[data-mode]').forEach(el => {
      const allowed = el.dataset.mode.split(/\s+/);
      el.hidden = !allowed.includes(m);
    });
    S.cal = [];
    S.penAnchors = [];
    S.selected.clear();
    updateCalHint();
    if (m === 'angle') setTool('add');
    renderAll();
  }

  function updateCalHint() {
    const map = {
      xy: S.calOpts.sharedOrigin ? 'Click 3 points: Origin (X1=Y1), X2, Y2 — or press Auto Detect Axes.' : 'Click 4 points in order: X1, X2, Y1, Y2.',
      barv: 'Click 2 reference points on the Y-axis: Y1 (bottom) and Y2 (top).',
      barh: 'Click 2 reference points on the X-axis: X1 (left) and X2 (right).',
      polar: 'Click 2 points: Center, then Reference (radius & angle).',
      tern: 'Click 3 corner vertices: A, B, then C.',
      pie: 'Click Center once, then click slice boundaries around the pie.',
      map: 'Click both ends of the scale bar, then click landmarks.',
      dist: 'Click both ends of the known scale bar, then measure distances.',
      angle: 'Click 3 points per angle: Arm A, Vertex, Arm B.',
      area: 'Click both ends of the scale bar, then click polygon vertices.'
    };
    $('calHint').textContent = map[S.mode] || '';
  }

  /** Dynamic Photoshop-style context Options Bar for every tool */
  function renderOptionsBar() {
    const bar = $('optsbar');
    const meta = TOOL_META[S.tool] || { name: S.tool, key: '' };
    let html = `<span class="opt-tool-badge">${meta.name} <span style="opacity:.5;font-weight:500">(${meta.key})</span></span>`;

    if (S.tool === 'select') {
      html += `<div class="opt-grp"><button class="btn sm" id="obSelAll">Select All</button><button class="btn sm" id="obSelInv">Invert</button><button class="btn sm" id="obSelNone">Deselect</button></div>`;
      html += `<div class="opt-grp"><button class="btn sm" id="obSelCopy">Copy</button><button class="btn sm" id="obSelPaste">Paste</button><button class="btn sm" id="obSelRev">Reverse</button></div>`;
    } else if (S.tool === 'lasso') {
      html += `<div class="opt-grp"><span style="color:var(--text-soft)">Drag freehand loop (hold Shift to add)</span></div>`;
      html += `<div class="opt-grp"><button class="btn sm" id="obSelAll">All</button><button class="btn sm" id="obSelNone">Deselect</button></div>`;
    } else if (S.tool === 'cal') {
      html += `<div class="opt-grp"><button class="btn sm pri" id="obAutoCal">Auto Detect Axes</button><button class="btn sm" id="obResetCal">Reset</button></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obShared" ${S.calOpts.sharedOrigin ? 'checked' : ''}> X1=Y1</label></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obParX" ${S.calOpts.parallelX ? 'checked' : ''}> Parallel X</label></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obParY" ${S.calOpts.parallelY ? 'checked' : ''}> Parallel Y</label></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obTicks" ${S.calOpts.useTicks ? 'checked' : ''}> Snap Ticks</label></div>`;
    } else if (S.tool === 'add') {
      html += `<div class="opt-grp"><label><input type="checkbox" id="obSnap" ${S.snapLive ? 'checked' : ''}> Snap to dark curve</label></div>`;
      html += `<div class="opt-grp">Radius <input type="number" id="obSnapRad" value="${S.snapRadius}" min="2" max="50"> px</div>`;
      html += `<div class="opt-grp">Style <select id="obLineStyle"><option value="solid" ${active().style !== 'dashed' ? 'selected' : ''}>Solid</option><option value="dashed" ${active().style === 'dashed' ? 'selected' : ''}>Dashed</option></select></div>`;
    } else if (S.tool === 'edit') {
      html += `<div class="opt-grp"><label><input type="checkbox" id="obSnap" ${S.snapLive ? 'checked' : ''}> Snap to curve</label></div>`;
      html += `<div class="opt-grp">Radius <input type="number" id="obSnapRad" value="${S.snapRadius}" min="2" max="50"> px</div>`;
      html += `<div class="opt-grp"><button class="btn sm" id="obEdSmooth">Smooth</button><button class="btn sm" id="obEdSimp">Simplify</button><button class="btn sm" id="obEdSub">×2</button></div>`;
    } else if (S.tool === 'pen') {
      html += `<div class="opt-grp">Points <input type="number" id="obPenPts" value="${$('resCount').value}" min="2" max="2000"></div>`;
      html += `<div class="opt-grp">Smooth <input type="range" id="obPenSmooth" min="0" max="10" step="0.5" value="${$('smStrength').value}"><span class="val-pill" id="obPenSmoothV">${$('smStrength').value}</span></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obPenJoin" ${S.penJoin ? 'checked' : ''}> Join existing</label></div>`;
      html += `<div class="opt-grp"><button class="btn sm pri" id="obPenCommit">Finish Fill</button><button class="btn sm" id="obPenClear">Clear</button></div>`;
    } else if (S.tool === 'wand') {
      html += `<div class="opt-grp">Tolerance <input type="number" id="obTol" value="${$('trTol').value}" min="15" max="160"></div>`;
      html += `<div class="opt-grp">Points <input type="number" id="obPts" value="${$('trCount').value}" min="5" max="1000"></div>`;
      html += `<div class="opt-grp">Smooth <input type="range" id="obWandSmooth" min="0" max="15" step="0.5" value="${$('trSmooth').value}"><span class="val-pill" id="obWandSmoothV">${$('trSmooth').value}</span></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obDark" ${$('trDarkOnly').checked ? 'checked' : ''}> Dark only</label></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obOverlap" ${$('trOverlap').checked ? 'checked' : ''}> Overlaps</label></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obTraceJoin" ${S.traceJoin ? 'checked' : ''}> Join existing</label></div>`;
    } else if (S.tool === 'redraw') {
      html += `<div class="opt-grp">Spacing <input type="range" id="obRdSpace" min="2" max="30" step="1" value="${S.redrawSpacing}"><span class="val-pill" id="obRdSpaceV">${S.redrawSpacing}px</span></div>`;
      html += `<div class="opt-grp">Smooth <input type="range" id="obRdSmooth" min="0" max="8" step="0.5" value="${S.redrawSmooth}"><span class="val-pill" id="obRdSmoothV">${S.redrawSmooth}</span></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obRdSnap" ${S.redrawSnap ? 'checked' : ''}> Snap to dark curve</label></div>`;
      html += `<div class="opt-grp">Radius <input type="number" id="obSnapRad" value="${S.snapRadius}" min="2" max="50"> px</div>`;
    } else if (S.tool === 'smoothb') {
      html += `<div class="opt-grp">Brush <input type="range" id="obBrush" min="4" max="80" value="${S.brushSize}"><span class="val-pill" id="obBrushV">${S.brushSize}px</span></div>`;
      html += `<div class="opt-grp">Strength <input type="range" id="obStr" min="0.5" max="6" step="0.5" value="${S.brushStrength}"><span class="val-pill" id="obStrV">${S.brushStrength}</span></div>`;
      html += `<div class="opt-grp">Passes <input type="number" id="obSmPass" value="${S.smoothPasses}" min="1" max="5"></div>`;
      html += `<div class="opt-grp"><label><input type="checkbox" id="obLockEnds" ${S.smoothLockEnds ? 'checked' : ''}> Lock ends</label></div>`;
    } else if (S.tool === 'magnet') {
      html += `<div class="opt-grp">Brush <input type="range" id="obBrush" min="4" max="80" value="${S.brushSize}"><span class="val-pill" id="obBrushV">${S.brushSize}px</span></div>`;
      html += `<div class="opt-grp">Pull Radius <input type="range" id="obMagRad" min="4" max="40" value="${S.snapRadius}"><span class="val-pill" id="obMagRadV">${S.snapRadius}px</span></div>`;
      html += `<div class="opt-grp">Strength <input type="range" id="obMagStr" min="20" max="100" step="5" value="${S.magnetStrength}"><span class="val-pill" id="obMagStrV">${S.magnetStrength}%</span></div>`;
      html += `<div class="opt-grp">Tol <input type="number" id="obMagTol" value="${S.magnetTol}" min="15" max="160"></div>`;
    } else if (S.tool === 'del') {
      html += `<div class="opt-grp">Mode <select id="obDelMode"><option value="brush" ${S.delMode === 'brush' ? 'selected' : ''}>Sweep Brush</option><option value="single" ${S.delMode === 'single' ? 'selected' : ''}>Single Point</option></select></div>`;
      if (S.delMode === 'brush') {
        html += `<div class="opt-grp">Brush <input type="range" id="obBrush" min="4" max="80" value="${S.brushSize}"><span class="val-pill" id="obBrushV">${S.brushSize}px</span></div>`;
      }
      html += `<div class="opt-grp"><button class="btn sm danger" id="obDelAll">Clear All</button></div>`;
    } else if (S.tool === 'pick') {
      html += `<div class="opt-grp">Sample <select id="obPickSz"><option value="1" ${S.pickSize === 1 ? 'selected' : ''}>1×1 px</option><option value="3" ${S.pickSize === 3 ? 'selected' : ''}>3×3 dark</option><option value="5" ${S.pickSize === 5 ? 'selected' : ''}>5×5 dark</option></select></div>`;
      html += `<div class="opt-grp"><span style="width:14px;height:14px;border-radius:4px;background:${$('trColor').value};border:1px solid var(--border-strong);display:inline-block"></span><span style="font-family:ui-monospace,monospace">${$('trColor').value.toUpperCase()}</span></div>`;
      html += `<div class="opt-grp"><button class="btn sm pri" id="obTracePicked">Trace This Color</button></div>`;
    } else if (S.tool === 'mask') {
      html += `<div class="opt-grp">Mode <select id="obMaskMode"><option value="paint" ${S.maskMode === 'paint' ? 'selected' : ''}>Paint Mask</option><option value="erase" ${S.maskMode === 'erase' ? 'selected' : ''}>Erase Mask</option></select></div>`;
      html += `<div class="opt-grp">Brush <input type="range" id="obBrush" min="4" max="80" value="${S.brushSize}"><span class="val-pill" id="obBrushV">${S.brushSize}px</span></div>`;
      html += `<div class="opt-grp">Opacity <input type="range" id="obMaskOp" min="15" max="80" step="5" value="${Math.round(S.maskOpacity * 100)}"><span class="val-pill" id="obMaskOpV">${Math.round(S.maskOpacity * 100)}%</span></div>`;
      html += `<div class="opt-grp"><button class="btn sm" id="obClearMask">Clear Mask</button></div>`;
    } else if (S.tool === 'roi') {
      const rw = S.roi ? Math.round(S.roi.x2 - S.roi.x1) : 0, rh = S.roi ? Math.round(S.roi.y2 - S.roi.y1) : 0;
      html += `<div class="opt-grp">${S.roi ? `ROI: <b>${rw}×${rh}px</b>` : 'Drag rectangle to restrict Auto-Trace'}</div>`;
      html += `<div class="opt-grp"><button class="btn sm pri" id="obTraceRoi">Trace in ROI</button><button class="btn sm" id="obUseFrame">Use Frame</button><button class="btn sm" id="obClearRoi">Clear</button></div>`;
    } else if (S.tool === 'crop') {
      const cw = S.cropBox ? Math.abs(Math.round(S.cropBox.x2 - S.cropBox.x1)) : 0, ch = S.cropBox ? Math.abs(Math.round(S.cropBox.y2 - S.cropBox.y1)) : 0;
      if (S.cropBox) html += `<div class="opt-grp">Size: <b>${cw}×${ch}px</b></div>`;
      html += `<div class="opt-grp"><button class="btn sm pri" id="obCropApply">Apply Crop</button><button class="btn sm" id="obCropCancel">Cancel</button></div>`;
    } else if (S.tool === 'hand') {
      html += `<div class="opt-grp"><button class="btn sm" id="obFit">Fit to Screen</button><button class="btn sm" id="obZoomIn">Zoom +</button><button class="btn sm" id="obZoomOut">Zoom -</button></div>`;
    }

    html += `<div class="opt-grp" style="margin-left:auto"><span style="color:var(--text-soft)">Active:</span> <span style="width:10px;height:10px;border-radius:50%;background:${active().color};display:inline-block"></span> <b style="color:var(--text)">${active().name}</b></div>`;
    bar.innerHTML = html;

    // Bind dynamic controls cleanly
    const ob = (id, ev, fn) => { const el = $(id); if (el) el.addEventListener(ev, fn); };
    ob('obBrush', 'input', e => { S.brushSize = +e.target.value; $('obBrushV').textContent = S.brushSize + 'px'; $('maskBrushSize').value = S.brushSize; $('maskBrushLbl').textContent = S.brushSize + 'px'; });
    ob('obStr', 'input', e => { S.brushStrength = +e.target.value; $('obStrV').textContent = e.target.value; });
    ob('obSmPass', 'input', e => S.smoothPasses = Math.max(1, Math.min(5, +e.target.value || 1)));
    ob('obLockEnds', 'change', e => S.smoothLockEnds = e.target.checked);
    ob('obSnap', 'change', e => S.snapLive = e.target.checked);
    ob('obSnapRad', 'input', e => S.snapRadius = Math.max(2, Math.min(50, +e.target.value || 14)));
    ob('obLineStyle', 'change', e => { active().style = e.target.value; renderCanvas(); });
    ob('obMagRad', 'input', e => { S.snapRadius = +e.target.value; $('obMagRadV').textContent = S.snapRadius + 'px'; });
    ob('obMagStr', 'input', e => { S.magnetStrength = +e.target.value; $('obMagStrV').textContent = S.magnetStrength + '%'; });
    ob('obMagTol', 'input', e => S.magnetTol = Math.max(15, Math.min(160, +e.target.value || 75)));
    ob('obRdSpace', 'input', e => { S.redrawSpacing = +e.target.value; $('obRdSpaceV').textContent = S.redrawSpacing + 'px'; });
    ob('obRdSmooth', 'input', e => { S.redrawSmooth = +e.target.value; $('obRdSmoothV').textContent = e.target.value; });
    ob('obRdSnap', 'change', e => S.redrawSnap = e.target.checked);
    ob('obDelMode', 'change', e => { S.delMode = e.target.value; renderOptionsBar(); });
    ob('obDelAll', 'click', () => { pushHistory(); active().pts = []; S.selected.clear(); renderAll(); });
    ob('obPickSz', 'change', e => S.pickSize = +e.target.value);
    ob('obTracePicked', 'click', () => traceIntoDataset(active()));
    ob('obMaskMode', 'change', e => S.maskMode = e.target.value);
    ob('obMaskOp', 'input', e => { S.maskOpacity = (+e.target.value) / 100; $('obMaskOpV').textContent = e.target.value + '%'; renderCanvas(); });
    ob('obClearMask', 'click', () => { if (S.maskCanvas) S.maskCanvas.getContext('2d').clearRect(0, 0, S.maskCanvas.width, S.maskCanvas.height); toast('Mask cleared'); renderCanvas(); });
    ob('obTraceRoi', 'click', () => traceIntoDataset(active()));
    ob('obUseFrame', 'click', () => { if (S.frame) { S.roi = { x1: S.frame.left, y1: S.frame.top, x2: S.frame.right, y2: S.frame.bottom }; renderOptionsBar(); renderCanvas(); } });
    ob('obClearRoi', 'click', () => { S.roi = null; renderOptionsBar(); renderCanvas(); });
    ob('obTol', 'input', e => $('trTol').value = e.target.value);
    ob('obPts', 'input', e => $('trCount').value = e.target.value);
    ob('obWandSmooth', 'input', e => { $('trSmooth').value = e.target.value; $('obWandSmoothV').textContent = e.target.value; });
    ob('obDark', 'change', e => $('trDarkOnly').checked = e.target.checked);
    ob('obOverlap', 'change', e => $('trOverlap').checked = e.target.checked);
    ob('obTraceJoin', 'change', e => S.traceJoin = e.target.checked);
    ob('obPenPts', 'input', e => $('resCount').value = e.target.value);
    ob('obPenSmooth', 'input', e => { $('smStrength').value = e.target.value; $('smStrengthLbl').textContent = e.target.value; $('obPenSmoothV').textContent = e.target.value; });
    ob('obPenJoin', 'change', e => S.penJoin = e.target.checked);
    ob('obPenCommit', 'click', commitPenFill);
    ob('obPenClear', 'click', () => { S.penAnchors = []; renderCanvas(); });
    ob('obEdSmooth', 'click', () => $('btnApplySmooth').click());
    ob('obEdSimp', 'click', () => $('btnSimplify').click());
    ob('obEdSub', 'click', () => $('btnSubdiv').click());
    ob('obCropApply', 'click', applyCrop);
    ob('obCropCancel', 'click', () => { S.cropBox = null; renderCanvas(); });
    ob('obAutoCal', 'click', () => runAutoDetectAxes(false));
    ob('obResetCal', 'click', () => { S.cal = []; S.calStep = 0; renderAll(); });
    ob('obShared', 'change', e => { $('optSharedOrigin').checked = e.target.checked; $('optSharedOrigin').onchange(); });
    ob('obParX', 'change', e => { $('optParallelX').checked = e.target.checked; $('optParallelX').onchange(); });
    ob('obParY', 'change', e => { $('optParallelY').checked = e.target.checked; $('optParallelY').onchange(); });
    ob('obTicks', 'change', e => { $('optUseTicks').checked = e.target.checked; $('optUseTicks').onchange(); });
    ob('obSelAll', 'click', () => { active().pts.forEach((_, i) => S.selected.add(i)); updateSelectionBar(); renderCanvas(); renderTable(); });
    ob('obSelInv', 'click', () => {
      const next = new Set();
      active().pts.forEach((_, i) => { if (!S.selected.has(i)) next.add(i); });
      S.selected = next; updateSelectionBar(); renderCanvas(); renderTable();
    });
    ob('obSelNone', 'click', () => { S.selected.clear(); updateSelectionBar(); renderCanvas(); renderTable(); });
    ob('obSelCopy', 'click', () => copyPointsFrom(S.activeDS));
    ob('obSelPaste', 'click', () => pastePointsInto(S.activeDS));
    ob('obSelRev', 'click', () => applyEditOp(pts => pts.slice().reverse(), 'Reversed selection'));
    ob('obFit', 'click', fitImage);
    ob('obZoomIn', 'click', () => zoomBy(1.25));
    ob('obZoomOut', 'click', () => zoomBy(1 / 1.25));
  }

  // ---- Pen Curve Fill ----
  function commitPenFill() {
    if (S.penAnchors.length < 2) return toast('Click at least 2 anchor corners along the curve.');
    pushHistory();
    const targetN = Math.max(2, Number($('resCount').value) || 40);
    const smVal = Number($('smStrength').value) || 0;
    let filled = smVal > 0
      ? CL.Analysis.catmullRomSample(S.penAnchors, Math.max(targetN, S.penAnchors.length * 4))
      : CL.Analysis.resampleSmart(S.penAnchors, Math.max(targetN, S.penAnchors.length * 2));
    if (smVal > 0) filled = CL.Analysis.smoothGaussian(filled, Math.max(0.5, smVal * 0.45));
    if (isFollower(active()) && S.lockAxis === 'x') {
      const snapped = [];
      for (const pp of primary().pts) {
        const y = CL.Analysis.interpAtX(filled, pp.x);
        if (Number.isFinite(y)) snapped.push({ x: pp.x, y });
      }
      if (snapped.length >= 2) filled = snapped;
    } else {
      filled = CL.Analysis.resampleSmart(filled, targetN);
    }
    const prevLen = active().pts.length;
    const res = mergePointsInto(active(), filled, { replace: !S.penJoin });
    S.penAnchors = [];
    if (!S.penJoin || !prevLen) {
      toast(`Filled ${res.total} ${smVal > 0 ? 'smooth ' : ''}points along curve`);
    } else {
      toast(`Joined +${res.added} ${smVal > 0 ? 'smooth ' : ''}points (${res.total} total)`);
    }
    renderAll();
  }

  // ---- Canvas Rendering (60fps crisp HiDPI) ----
  function renderCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const W = cv.width / dpr, H = cv.height / dpr;
    ctx.clearRect(0, 0, W, H);
    if (!S.imgCanvas) return;

    ctx.save();
    ctx.translate(S.panX, S.panY);
    ctx.scale(S.zoom, S.zoom);

    // Plot image with crisp paper shadow
    ctx.save();
    ctx.shadowColor = 'rgba(15,23,42,0.12)';
    ctx.shadowBlur = 18 / S.zoom;
    ctx.globalAlpha = S.imgOpacity;
    ctx.imageSmoothingEnabled = S.zoom < 2.2;
    ctx.drawImage(S.imgCanvas, 0, 0);
    ctx.restore();

    // User Exclusion Mask overlay
    if (S.maskCanvas) {
      ctx.save();
      ctx.globalAlpha = S.maskOpacity;
      ctx.drawImage(S.maskCanvas, 0, 0);
      ctx.restore();
    }

    // Detected plot frame subtle outline
    if (S.frame && S.mode === 'xy') {
      ctx.save();
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.25)';
      ctx.lineWidth = 1 / S.zoom;
      ctx.setLineDash([4 / S.zoom, 4 / S.zoom]);
      ctx.strokeRect(S.frame.left, S.frame.top, S.frame.right - S.frame.left, S.frame.bottom - S.frame.top);
      ctx.restore();
    }

    // Fixed Primary Axis Reference Guide Lines at EXACTLY 20% visibility!
    if (S.showRefGuides && S.mode === 'xy' && S.lockAxis !== 'none' && primary().pts.length > 0) {
      const bounds = S.frame || CL.Math.getCalBounds(S.cal) || { left: 0, right: S.imgCanvas.width, top: 0, bottom: S.imgCanvas.height };
      ctx.save();
      const rgb = CL.Vision.hexToRgb(primary().color || '#e11d48');
      ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.20)`;
      ctx.lineWidth = Math.max(0.8 / S.zoom, 0.5);
      ctx.beginPath();
      for (const p of primary().pts) {
        if (S.lockAxis === 'x') {
          ctx.moveTo(p.x, bounds.top);
          ctx.lineTo(p.x, bounds.bottom);
        } else {
          ctx.moveTo(bounds.left, p.y);
          ctx.lineTo(bounds.right, p.y);
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // ROI rectangle
    if (S.roi) {
      ctx.save();
      ctx.strokeStyle = '#0ea5e9';
      ctx.fillStyle = 'rgba(14,165,233,0.08)';
      ctx.lineWidth = 1.6 / S.zoom;
      ctx.setLineDash([6 / S.zoom, 4 / S.zoom]);
      ctx.fillRect(S.roi.x1, S.roi.y1, S.roi.x2 - S.roi.x1, S.roi.y2 - S.roi.y1);
      ctx.strokeRect(S.roi.x1, S.roi.y1, S.roi.x2 - S.roi.x1, S.roi.y2 - S.roi.y1);
      ctx.restore();
    }

    // Crop box
    if (S.cropBox) {
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.fillStyle = 'rgba(245,158,11,0.12)';
      ctx.lineWidth = 1.8 / S.zoom;
      ctx.fillRect(S.cropBox.x1, S.cropBox.y1, S.cropBox.x2 - S.cropBox.x1, S.cropBox.y2 - S.cropBox.y1);
      ctx.strokeRect(S.cropBox.x1, S.cropBox.y1, S.cropBox.x2 - S.cropBox.x1, S.cropBox.y2 - S.cropBox.y1);
      ctx.restore();
    }

    // Render all visible datasets
    if (S.showOverlay) {
      S.datasets.forEach((ds, di) => {
        if (ds.visible === false || !ds.pts.length) return;
        const isAct = di === S.activeDS;
        ctx.save();
        ctx.strokeStyle = ds.color;
        ctx.lineWidth = (isAct ? 2.4 : 1.7) / S.zoom;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        if (ds.style === 'dashed') ctx.setLineDash([7 / S.zoom, 4 / S.zoom]);
        ctx.globalAlpha = isAct ? 0.95 : 0.72;

        if (S.mode !== 'barv' && S.mode !== 'barh' && S.mode !== 'pie' && S.mode !== 'angle' && ds.pts.length > 1) {
          ctx.beginPath();
          ctx.moveTo(ds.pts[0].x, ds.pts[0].y);
          for (let i = 1; i < ds.pts.length; i++) ctx.lineTo(ds.pts[i].x, ds.pts[i].y);
          if (S.mode === 'area' && ds.pts.length >= 3) ctx.closePath();
          ctx.stroke();
          if (S.mode === 'area') {
            ctx.fillStyle = ds.color + '26';
            ctx.fill();
            if (S.cal.length >= 2) {
              const cx = ds.pts.reduce((a, p) => a + p.x, 0) / ds.pts.length;
              const cy = ds.pts.reduce((a, p) => a + p.y, 0) / ds.pts.length;
              const f = CL.Math.mapScaleFactor(S.cal, getCfg());
              const area = CL.Math.polygonArea(ds.pts) * f * f;
              const fs = Math.max(9, 11 / S.zoom);
              ctx.font = `700 ${fs}px system-ui, sans-serif`;
              ctx.fillStyle = '#111827';
              ctx.textAlign = 'center';
              ctx.fillText(`${area.toFixed(1)} ${getCfg().mapUnit}²`, cx, cy);
            }
          }
          if (S.mode === 'dist' && S.cal.length >= 2) {
            const f = CL.Math.mapScaleFactor(S.cal, getCfg());
            const fs = Math.max(8, 10 / S.zoom);
            ctx.font = `600 ${fs}px system-ui, sans-serif`;
            ctx.fillStyle = '#111827';
            ctx.textAlign = 'center';
            for (let i = 1; i < ds.pts.length; i++) {
              const a = ds.pts[i - 1], b = ds.pts[i];
              const len = CL.Math.distance(a, b) * f;
              ctx.fillText(`${len.toFixed(1)}${getCfg().mapUnit}`, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5 - 5 / S.zoom);
            }
          }
        }

        // Angle mode: draw discrete 3-point angle arms (A-V-B), arc & degree label
        if (S.mode === 'angle' && ds.pts.length >= 2) {
          const fs = Math.max(9, 11 / S.zoom);
          ctx.font = `700 ${fs}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          for (let i = 0; i + 1 < ds.pts.length; i += 3) {
            const a = ds.pts[i], v = ds.pts[i + 1], b = ds.pts[i + 2];
            ctx.beginPath();
            ctx.moveTo(a.x, a.y); ctx.lineTo(v.x, v.y);
            if (b) ctx.lineTo(b.x, b.y);
            ctx.stroke();
            if (b) {
              const deg = CL.Math.angleDeg(a, v, b);
              const rArc = Math.min(24, CL.Math.distance(a, v) * 0.35, CL.Math.distance(b, v) * 0.35);
              const a1 = Math.atan2(a.y - v.y, a.x - v.x);
              const a2 = Math.atan2(b.y - v.y, b.x - v.x);
              let diff = a2 - a1;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              ctx.beginPath();
              ctx.arc(v.x, v.y, rArc, a1, a1 + diff, diff < 0);
              ctx.stroke();
              const mid = a1 + diff * 0.5;
              ctx.fillStyle = '#111827';
              ctx.fillText(`${deg.toFixed(1)}°`, v.x + Math.cos(mid) * (rArc + 14 / S.zoom), v.y + Math.sin(mid) * (rArc + 14 / S.zoom));
            }
          }
        }

        // Pie slices radial lines + % labels
        if (S.mode === 'pie' && S.cal[0]) {
          ctx.beginPath();
          for (const p of ds.pts) { ctx.moveTo(S.cal[0].x, S.cal[0].y); ctx.lineTo(p.x, p.y); }
          ctx.stroke();
          if (ds.pts.length >= 2) {
            const cfg = getCfg();
            const slices = CL.Math.pieAngles(S.cal[0], ds.pts, cfg.pieDir, cfg.pieClose, CL.Math.parseValue(cfg.pieTotal, 'linear'));
            const avgR = ds.pts.reduce((acc, p) => acc + CL.Math.distance(S.cal[0], p), 0) / ds.pts.length;
            const fs = Math.max(9, 11 / S.zoom);
            ctx.font = `700 ${fs}px system-ui, sans-serif`;
            ctx.fillStyle = '#111827';
            ctx.textAlign = 'center';
            slices.forEach(sl => {
              const dir = cfg.pieDir === 'cw' ? 1 : -1;
              const mid = sl.a1 + dir * (sl.angleDeg * Math.PI / 180) * 0.5;
              const tx = S.cal[0].x + Math.cos(mid) * avgR * 0.58;
              const ty = S.cal[0].y + Math.sin(mid) * avgR * 0.58;
              ctx.fillText(`${sl.percent.toFixed(1)}%`, tx, ty);
            });
          }
        }

        // Points / handles
        ds.pts.forEach((p, pi) => {
          const isSel = isAct && S.selected.has(pi);
          const r = (isSel ? 5.2 : (isAct ? 3.5 : 2.5)) / S.zoom;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fillStyle = isSel ? '#f59e0b' : (isAct ? '#ffffff' : ds.color);
          ctx.fill();
          ctx.lineWidth = (isSel ? 2.0 : 1.4) / S.zoom;
          ctx.strokeStyle = isSel ? '#0f172a' : ds.color;
          ctx.stroke();
        });
        ctx.restore();
      });
    }

    // Pen anchors preview
    if (S.penAnchors.length) {
      ctx.save();
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = 1.8 / S.zoom;
      ctx.setLineDash([4 / S.zoom, 3 / S.zoom]);
      ctx.beginPath();
      ctx.moveTo(S.penAnchors[0].x, S.penAnchors[0].y);
      S.penAnchors.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.stroke();
      ctx.setLineDash([]);
      S.penAnchors.forEach(p => {
        ctx.fillStyle = '#7c3aed';
        ctx.fillRect(p.x - 4 / S.zoom, p.y - 4 / S.zoom, 8 / S.zoom, 8 / S.zoom);
      });
      ctx.restore();
    }

    // Redraw stroke preview
    if (S.redrawPts.length > 1) {
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.8 / S.zoom;
      ctx.beginPath();
      ctx.moveTo(S.redrawPts[0].x, S.redrawPts[0].y);
      S.redrawPts.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.stroke();
      ctx.restore();
    }

    // Calibration lines & markers (X1, X2, Y1, Y2)
    drawCalibrationOverlay();

    // Marquee selection box
    if (S.marquee) {
      ctx.save();
      ctx.fillStyle = 'rgba(37,99,235,0.12)';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.2 / S.zoom;
      ctx.setLineDash([4 / S.zoom, 3 / S.zoom]);
      const x = Math.min(S.marquee.x1, S.marquee.x2), y = Math.min(S.marquee.y1, S.marquee.y2);
      const w = Math.abs(S.marquee.x2 - S.marquee.x1), h = Math.abs(S.marquee.y2 - S.marquee.y1);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }

    // Lasso polygon
    if (S.lassoPts.length > 1) {
      ctx.save();
      ctx.fillStyle = 'rgba(37,99,235,0.12)';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.4 / S.zoom;
      ctx.setLineDash([4 / S.zoom, 3 / S.zoom]);
      ctx.beginPath();
      ctx.moveTo(S.lassoPts[0].x, S.lassoPts[0].y);
      S.lassoPts.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Brush cursor preview
    if (S.mouseCanvas && ['mask', 'smoothb', 'magnet', 'del'].includes(S.tool)) {
      ctx.save();
      ctx.strokeStyle = S.tool === 'mask' ? '#e11d48' : S.tool === 'del' ? '#ef4444' : '#2563eb';
      ctx.lineWidth = 1.4 / S.zoom;
      ctx.beginPath();
      ctx.arc(S.mouseCanvas.x, S.mouseCanvas.y, S.brushSize * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawCalibrationOverlay() {
    if (!S.cal.length || !S.showAxisLabels) return;
    const labels = S.mode === 'xy' ? ['X1', 'X2', 'Y1', 'Y2'] :
      S.mode === 'barv' ? ['Y1', 'Y2'] : S.mode === 'barh' ? ['X1', 'X2'] :
      S.mode === 'polar' ? ['C', 'R0'] : S.mode === 'tern' ? ['A', 'B', 'C'] :
      S.mode === 'pie' ? ['C'] : ['P1', 'P2'];
    const colors = ['#2563eb', '#2563eb', '#e11d48', '#e11d48'];

    // Smoothly shrink markers & label tags when zooming in so fine curves stay 100% visible!
    const screenScale = S.zoom <= 1 ? 1 : Math.max(0.55, 1 / Math.sqrt(S.zoom));
    const lw = (1.5 * screenScale) / S.zoom;
    const r = (6 * screenScale) / S.zoom;
    const fs = (10.5 * screenScale) / S.zoom;

    ctx.save();
    if (S.mode === 'xy' && S.cal.length >= 2) {
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.70)';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(S.cal[0].x, S.cal[0].y);
      ctx.lineTo(S.cal[1].x, S.cal[1].y);
      ctx.stroke();
    }
    if (S.mode === 'xy' && S.cal.length >= 4) {
      ctx.strokeStyle = 'rgba(225, 29, 72, 0.70)';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(S.cal[2].x, S.cal[2].y);
      ctx.lineTo(S.cal[3].x, S.cal[3].y);
      ctx.stroke();
    }
    if (S.mode === 'tern' && S.cal.length === 3) {
      ctx.strokeStyle = 'rgba(37,99,235,0.65)';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(S.cal[0].x, S.cal[0].y);
      ctx.lineTo(S.cal[1].x, S.cal[1].y);
      ctx.lineTo(S.cal[2].x, S.cal[2].y);
      ctx.closePath();
      ctx.stroke();
    }
    if (['barv', 'barh', 'map', 'dist', 'area', 'polar'].includes(S.mode) && S.cal.length >= 2) {
      ctx.strokeStyle = 'rgba(37,99,235,0.75)';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(S.cal[0].x, S.cal[0].y);
      ctx.lineTo(S.cal[1].x, S.cal[1].y);
      ctx.stroke();
      if (S.mode === 'polar') {
        const rr = CL.Math.distance(S.cal[0], S.cal[1]);
        ctx.save();
        ctx.setLineDash([4 / S.zoom, 4 / S.zoom]);
        ctx.strokeStyle = 'rgba(37,99,235,0.45)';
        ctx.beginPath();
        ctx.arc(S.cal[0].x, S.cal[0].y, rr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    S.cal.forEach((p, i) => {
      const col = colors[i] || '#2563eb';
      ctx.beginPath();
      ctx.moveTo(p.x - r * 1.5, p.y); ctx.lineTo(p.x + r * 1.5, p.y);
      ctx.moveTo(p.x, p.y - r * 1.5); ctx.lineTo(p.x, p.y + r * 1.5);
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.62, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.stroke();

      // Label tag — shrinks cleanly when zooming in, zero giant text!
      const lbl = (S.mode === 'xy' && S.calOpts.sharedOrigin && i === 0 && S.cal[2] && Math.hypot(p.x - S.cal[2].x, p.y - S.cal[2].y) < 1.5) ? 'X1·Y1' :
        (S.mode === 'xy' && S.calOpts.sharedOrigin && i === 2 && S.cal[0] && Math.hypot(p.x - S.cal[0].x, p.y - S.cal[0].y) < 1.5) ? '' : (labels[i] || '');
      if (lbl) {
        ctx.font = `700 ${fs}px system-ui, sans-serif`;
        const tw = ctx.measureText(lbl).width;
        const pad = 2.5 * screenScale / S.zoom;
        const tx = p.x + (7 * screenScale) / S.zoom;
        const ty = p.y - (8 * screenScale) / S.zoom;
        ctx.fillStyle = col;
        ctx.globalAlpha = S.zoom > 3 ? 0.72 : 0.92;
        ctx.fillRect(tx - pad, ty - fs, tw + pad * 2, fs + pad * 1.4);
        ctx.fillStyle = '#fff';
        ctx.fillText(lbl, tx, ty - pad * 0.15);
        ctx.globalAlpha = 1;
      }
    });
    ctx.restore();
  }

  // ---- Magnifier Loupe ----
  function updateLoupe(pt) {
    const box = $('loupe-box');
    if (!S.imgCanvas || !$('optLoupe').checked || !pt) { box.style.display = 'none'; return; }
    box.style.display = 'flex';
    const mag = Number($('loupeMag').value) || 7;
    const size = lp.width;
    const halfSrc = size / (2 * mag);
    lctx.save();
    lctx.clearRect(0, 0, size, size);
    lctx.fillStyle = '#fff';
    lctx.fillRect(0, 0, size, size);
    lctx.imageSmoothingEnabled = false;
    lctx.drawImage(S.imgCanvas, pt.x - halfSrc, pt.y - halfSrc, halfSrc * 2, halfSrc * 2, 0, 0, size, size);
    // Crosshair
    lctx.strokeStyle = 'rgba(225,29,72,0.85)';
    lctx.lineWidth = 1;
    lctx.beginPath();
    lctx.moveTo(size * 0.5, 0); lctx.lineTo(size * 0.5, size);
    lctx.moveTo(0, size * 0.5); lctx.lineTo(size, size * 0.5);
    lctx.stroke();
    lctx.restore();

    const hex = sampleColorHex(pt.x, pt.y);
    $('loupe-swatch').style.background = hex;
    const cfg = getCfg();
    const dv = CL.Math.pixelToData(pt.x, pt.y, S.mode, S.cal, cfg);
    $('loupe-coord').textContent = S.cal.length >= 2
      ? `${CL.Math.formatValue(dv.x, cfg.scaleX, 'auto', 4)}, ${CL.Math.formatValue(dv.y, cfg.scaleY, 'auto', 4)}`
      : `${Math.round(pt.x)}, ${Math.round(pt.y)} px`;
  }

  // ---- Mini Preview Chart (displays ALL visible datasets in a single combined plot!) ----
  function drawCombinedPlot(targetCanvas, targetCtx, opts = {}) {
    const W = targetCanvas.width, H = targetCanvas.height;
    const isLarge = !!opts.large;
    const showTicks = isLarge || !!opts.showAxesTicks;
    targetCtx.clearRect(0, 0, W, H);
    if (isLarge || opts.showAxesTicks) { targetCtx.fillStyle = '#ffffff'; targetCtx.fillRect(0, 0, W, H); }

    const cfg = getCfg();
    const series = S.datasets
      .map((ds, idx) => {
        let data = ds.pts.map(p => CL.Math.pixelToData(p.x, p.y, S.mode, S.cal, cfg))
          .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
        if (opts.sort === 'asc') data.sort((a, b) => a.x - b.x);
        else if (opts.sort === 'desc') data.sort((a, b) => b.x - a.x);
        else if (opts.sort === 'nn') data = CL.Analysis.sortNearest(data);
        return { ds, idx, isAct: idx === S.activeDS, data };
      })
      .filter(s => (opts.exportOnly ? s.ds.exportOn !== false : s.ds.visible !== false) && s.data.length >= 1);

    if (!series.length) {
      targetCtx.fillStyle = '#94a3b8';
      targetCtx.font = `${isLarge ? 14 : 11}px system-ui, sans-serif`;
      targetCtx.textAlign = 'center';
      targetCtx.fillText('No curve data yet', W * 0.5, H * 0.5 + 4);
      S.fitResult = null;
      if ($('fitReadout')) $('fitReadout').textContent = '';
      return;
    }

    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    series.forEach(s => s.data.forEach(p => {
      if (p.x < xMin) xMin = p.x;
      if (p.x > xMax) xMax = p.x;
      if (p.y < yMin) yMin = p.y;
      if (p.y > yMax) yMax = p.y;
    }));
    if (xMax === xMin) { xMin -= 1; xMax += 1; }
    if (yMax === yMin) { yMin -= 1; yMax += 1; }

    const padL = isLarge ? 62 : (showTicks ? 38 : 12);
    const padR = isLarge ? 24 : 10;
    const padT = isLarge ? 24 : (showTicks ? 12 : 16);
    const padB = isLarge ? 42 : (showTicks ? 22 : 12);
    const mapX = x => padL + ((x - xMin) / (xMax - xMin)) * (W - padL - padR);
    const mapY = y => H - padB - ((y - yMin) / (yMax - yMin)) * (H - padT - padB);

    // Light grid lines & ticks for large chart and export plot preview
    if (showTicks) {
      const steps = isLarge ? 5 : 3;
      targetCtx.strokeStyle = '#e2e8f0';
      targetCtx.lineWidth = 1;
      targetCtx.font = `${isLarge ? 11 : 9}px system-ui, sans-serif`;
      targetCtx.fillStyle = '#475569';
      for (let i = 0; i <= steps; i++) {
        const xv = xMin + (xMax - xMin) * (i / steps);
        const sx = mapX(xv);
        targetCtx.beginPath(); targetCtx.moveTo(sx, padT); targetCtx.lineTo(sx, H - padB); targetCtx.stroke();
        targetCtx.textAlign = 'center';
        targetCtx.fillText(CL.Math.formatValue(xv, cfg.scaleX, 'auto', isLarge ? 4 : 3), sx, H - padB + (isLarge ? 16 : 12));

        const yv = yMin + (yMax - yMin) * (i / steps);
        const sy = mapY(yv);
        targetCtx.beginPath(); targetCtx.moveTo(padL, sy); targetCtx.lineTo(W - padR, sy); targetCtx.stroke();
        targetCtx.textAlign = 'right';
        targetCtx.fillText(CL.Math.formatValue(yv, cfg.scaleY, 'auto', isLarge ? 4 : 3), padL - (isLarge ? 8 : 4), sy + 3);
      }
      if (isLarge) {
        targetCtx.fillStyle = '#0f172a';
        targetCtx.font = 'bold 12px system-ui, sans-serif';
        targetCtx.textAlign = 'center';
        targetCtx.fillText('X', (padL + W - padR) * 0.5, H - 8);
        targetCtx.save();
        targetCtx.translate(16, (padT + H - padB) * 0.5);
        targetCtx.rotate(-Math.PI / 2);
        targetCtx.fillText('Y', 0, 0);
        targetCtx.restore();
      }
    }

    // Plot axes box
    targetCtx.strokeStyle = showTicks ? '#334155' : 'rgba(148,163,184,0.45)';
    targetCtx.lineWidth = isLarge ? 1.2 : 1;
    targetCtx.beginPath();
    if (showTicks) {
      targetCtx.rect(padL, padT, W - padL - padR, H - padT - padB);
    } else {
      targetCtx.moveTo(padL, padT); targetCtx.lineTo(padL, H - padB); targetCtx.lineTo(W - padR, H - padB);
    }
    targetCtx.stroke();

    // Draw EVERY visible dataset in one combined plot
    series.forEach(s => {
      const sorted = s.data;
      targetCtx.save();
      targetCtx.strokeStyle = s.ds.color;
      targetCtx.fillStyle = s.ds.color;
      targetCtx.lineWidth = isLarge ? (s.isAct ? 2.6 : 1.9) : (s.isAct ? 2.1 : 1.4);
      targetCtx.globalAlpha = isLarge ? 0.95 : (s.isAct ? 1 : 0.78);
      targetCtx.lineJoin = 'round';
      targetCtx.lineCap = 'round';
      if (s.ds.style === 'dashed') targetCtx.setLineDash([6, 4]);
      if (sorted.length >= 2) {
        targetCtx.beginPath();
        sorted.forEach((p, i) => i ? targetCtx.lineTo(mapX(p.x), mapY(p.y)) : targetCtx.moveTo(mapX(p.x), mapY(p.y)));
        targetCtx.stroke();
      }
      targetCtx.setLineDash([]);
      if (isLarge || sorted.length <= 12) {
        sorted.forEach(p => {
          targetCtx.beginPath();
          targetCtx.arc(mapX(p.x), mapY(p.y), isLarge ? (s.isAct ? 3.2 : 2.2) : 2, 0, Math.PI * 2);
          targetCtx.fill();
        });
      }
      targetCtx.restore();
    });

    // Tiny series indicator pill inside mini chart
    if (!isLarge && series.length > 0) {
      targetCtx.fillStyle = '#64748b';
      targetCtx.font = '600 9.5px system-ui, sans-serif';
      targetCtx.textAlign = 'right';
      targetCtx.fillText(`${series.length} series`, W - 6, 10);
    }

    // Curve fit overlay (for active dataset)
    if (!isLarge) {
      const actSer = series.find(s => s.isAct);
      const ft = $('fitType').value;
      S.fitResult = null;
      if (ft !== 'none' && actSer && actSer.data.length >= 2) {
        if (ft.startsWith('poly')) S.fitResult = CL.Analysis.fitPolynomial(actSer.data, +ft.slice(4));
        else if (ft === 'exp') S.fitResult = CL.Analysis.fitExponential(actSer.data);
        else if (ft === 'power') S.fitResult = CL.Analysis.fitPower(actSer.data);
      }
      if (S.fitResult) {
        $('fitReadout').textContent = S.fitResult.label;
        targetCtx.strokeStyle = '#f59e0b';
        targetCtx.lineWidth = 1.6;
        targetCtx.setLineDash([4, 3]);
        targetCtx.beginPath();
        for (let i = 0; i <= 40; i++) {
          const xv = xMin + (xMax - xMin) * (i / 40);
          const yv = S.fitResult.predict(xv);
          if (Number.isFinite(yv)) i ? targetCtx.lineTo(mapX(xv), mapY(yv)) : targetCtx.moveTo(mapX(xv), mapY(yv));
        }
        targetCtx.stroke();
        targetCtx.setLineDash([]);
      } else {
        $('fitReadout').textContent = '';
      }
    }
  }

  function renderMiniChart() {
    drawCombinedPlot(mc, mctx, { large: false });
  }

  function openAllPlotDialog() {
    const dlg = $('allPlotDlg');
    const ac = $('allPlotCanvas');
    drawCombinedPlot(ac, ac.getContext('2d'), { large: true });
    const leg = $('allPlotLegend');
    leg.innerHTML = '';
    S.datasets.forEach(ds => {
      if (ds.visible === false || !ds.pts.length) return;
      const item = document.createElement('span');
      item.style.cssText = 'display:inline-flex;align-items:center;gap:6px;font-weight:500';
      item.innerHTML = `<span style="width:14px;height:3px;border-radius:2px;background:${ds.color};display:inline-block"></span>${ds.name} <span style="color:var(--text-soft)">(${ds.pts.length} pts)</span>`;
      leg.appendChild(item);
    });
    if (!leg.children.length) leg.innerHTML = '<span style="color:var(--text-muted)">No visible datasets with points yet.</span>';
    openModal(dlg);
  }

  // ---- Searchable Keyboard Shortcuts Directory ----
  const SHORTCUT_GROUPS = [
    {
      cat: 'tools', title: 'Drawing & Editing Tools',
      items: [
        ['Select & Move (group drag / box)', ['V']],
        ['Lasso Freehand Select', ['L']],
        ['Hand / Pan Canvas', ['H', 'Space']],
        ['Calibrate Axes (X1/X2/Y1/Y2)', ['X']],
        ['Add Points on Curve', ['A']],
        ['Edit Node / Insert on Line', ['E']],
        ['Pen Curve Fill (anchors)', ['P']],
        ['Magic Trace Wand (seed click)', ['W']],
        ['Redraw Stretch (overdraw)', ['B']],
        ['Smooth Brush', ['S']],
        ['Magnet Snap Brush', ['M']],
        ['Eraser / Delete Points', ['D']],
        ['Eyedropper Color Picker', ['I']],
        ['Exclusion Mask Brush', ['K']],
        ['Trace Region (ROI Box)', ['R']],
        ['Crop Image', ['C']]
      ]
    },
    {
      cat: 'panels', title: 'Switch Studio Panels',
      items: [
        ['Calibrate & Axes panel', ['1']],
        ['Auto-Trace Lines panel', ['2']],
        ['Series / Datasets & Lock panel', ['3']],
        ['Polish & Smoothing panel', ['4']],
        ['Image Lab & Magnifier panel', ['5']],
        ['Export & Plot Preview panel', ['6']],
        ['Cycle Next / Previous Dataset', ['Tab', 'Shift+Tab']],
        ['Jump to Dataset 1 – 9', ['Alt+1–9']]
      ]
    },
    {
      cat: 'actions', title: 'Core Functions & Actions',
      items: [
        ['Open Plot Image', ['Ctrl+O']],
        ['Save Project (.json)', ['Ctrl+S']],
        ['Save Annotated PNG Overlay', ['Ctrl+Shift+S']],
        ['Download Export File', ['Ctrl+E']],
        ['Open Combined Datasets Plot', ['Ctrl+Shift+E']],
        ['Undo / Redo', ['Ctrl+Z', 'Ctrl+Y']],
        ['Auto Detect Axes', ['F1', 'Alt+D']],
        ['Auto-Trace Active Line', ['Alt+T']],
        ['Auto-Trace All Colors', ['Ctrl+Alt+T']],
        ['New Dataset / Duplicate', ['Alt+N', 'Alt+Shift+D']],
        ['Cycle Fixed Axis Lock (X / Y / Off)', ['Alt+X']],
        ['Sync Followers to Primary Axis', ['Alt+S']],
        ['Select All / Deselect / Invert', ['Ctrl+A', 'Ctrl+Shift+A', 'Ctrl+I']],
        ['Copy / Paste Points', ['Ctrl+C', 'Ctrl+V']],
        ['Delete Selected (or last Pen anchor)', ['Del', 'Backspace']],
        ['Apply Smooth / De-Spike', ['Ctrl+Shift+M', 'Ctrl+Shift+K']],
        ['Reverse / Flip V / Flip H', ['Alt+R', 'Alt+V', 'Alt+H']],
        ['Commit Pen Curve Fill', ['Enter']]
      ]
    },
    {
      cat: 'values', title: 'Adjust Live Values & Nudging',
      items: [
        ['Decrease / Increase Brush Size', ['[', ']']],
        ['Decrease / Increase Smoothness', ['Shift+[', 'Shift+]']],
        ['Decrease / Increase Color Tolerance', ['Alt+[', 'Alt+]']],
        ['Decrease / Increase Target Points (±5)', [',', '.']],
        ['Decrease / Increase Target Points (±20)', ['Shift+,', 'Shift+.']],
        ['Nudge Selected Points (1 px)', ['↑', '↓', '←', '→']],
        ['Nudge Selected Points (10 px)', ['Shift+Arrows']]
      ]
    },
    {
      cat: 'view', title: 'View, Zoom & Workspace',
      items: [
        ['Zoom In / Zoom Out', ['+', '-']],
        ['Fit Image to Screen', ['0']],
        ['Toggle Lines Overlay', ['O']],
        ['Toggle 20% Primary Guides', ['G']],
        ['Toggle Axis Labels (X1/X2/Y1/Y2)', ['N']],
        ['Toggle Light / Dark Theme', ['T']],
        ['Toggle Left Data Sheet', ['Ctrl+[']],
        ['Toggle Right Inspector', ['Ctrl+]']],
        ['Focus Canvas (toggle both docks)', ['\\']],
        ['Toggle Full Screen', ['F']],
        ['Open / Close Keyboard Shortcuts', ['?', 'Ctrl+/']]
      ]
    }
  ];

  let scActiveCat = 'all';
  function renderShortcutsModal() {
    const q = ($('scSearch').value || '').trim().toLowerCase();
    const body = $('scList');
    body.innerHTML = '';
    let shown = 0;
    SHORTCUT_GROUPS.forEach(g => {
      if (scActiveCat !== 'all' && g.cat !== scActiveCat) return;
      const matches = g.items.filter(([lbl, keys]) => !q || lbl.toLowerCase().includes(q) || keys.some(k => k.toLowerCase().includes(q)));
      if (!matches.length) return;
      const sec = document.createElement('div');
      sec.innerHTML = `<div class="sc-section-title">${g.title}</div>`;
      const grid = document.createElement('div');
      grid.className = 'sc-grid';
      matches.forEach(([lbl, keys]) => {
        const row = document.createElement('div');
        row.className = 'sc-row';
        row.innerHTML = `<span class="sc-label">${lbl}</span><span class="sc-keys">${keys.map(k => `<kbd>${k}</kbd>`).join('')}</span>`;
        grid.appendChild(row);
        shown++;
      });
      sec.appendChild(grid);
      body.appendChild(sec);
    });
    if (!shown) {
      body.innerHTML = '<div class="hint" style="text-align:center;padding:32px">No shortcuts match your search.</div>';
    }
  }

  function openShortcutsModal() {
    const dlg = $('shortcutsDlg');
    if (!dlg) return;
    if (dlg.open) { closeModal(dlg); return; }
    $('scSearch').value = '';
    renderShortcutsModal();
    openModal(dlg);
    setTimeout(() => $('scSearch').focus(), 20);
  }

  // ---- Datasets Panel Rendering ----
  function renderDatasets() {
    const list = $('dsList');
    list.innerHTML = '';
    $('dsCountLbl').textContent = `${S.datasets.length} series`;
    $('activeColorPill').style.background = active().color;
    $('dataTitle').textContent = active().name;

    S.datasets.forEach((ds, i) => {
      const isAct = i === S.activeDS;
      const isPrim = S.mode === 'xy' && S.lockAxis !== 'none' && i === S.primaryDS;
      const card = document.createElement('div');
      card.className = 'ds-card' + (isAct ? ' act' : '') + (isPrim ? ' primary' : '') + (ds.visible === false ? ' off' : '');
      card.onclick = e => {
        if (e.target.closest('button,input')) return;
        S.activeDS = i;
        S.selected.clear();
        $('trName').value = ds.name;
        $('trColor').value = ds.color;
        renderAll();
      };

      const col = document.createElement('input');
      col.type = 'color'; col.value = ds.color;
      col.oninput = () => { ds.color = col.value; if (isAct) $('trColor').value = col.value; renderCanvas(); renderMiniChart(); $('activeColorPill').style.background = active().color; };

      const name = document.createElement('input');
      name.type = 'text'; name.className = 'ds-name'; name.value = ds.name;
      name.onfocus = () => { S.activeDS = i; };
      name.oninput = () => { ds.name = name.value; if (isAct) $('dataTitle').textContent = ds.name; };

      const cnt = document.createElement('span');
      cnt.className = 'ds-cnt'; cnt.textContent = ds.pts.length;

      const eye = document.createElement('button');
      eye.className = 'ds-mini'; eye.innerHTML = `<svg class="ico"><use href="#${ds.visible === false ? 'i-eyeoff' : 'i-eye'}"/></svg>`;
      eye.dataset.tip = ds.visible === false ? 'Show Series' : 'Hide Series';
      eye.onclick = e => { e.stopPropagation(); ds.visible = ds.visible === false ? true : false; renderAll(); };

      const menu = document.createElement('button');
      menu.className = 'ds-mini'; menu.innerHTML = `<svg class="ico"><use href="#i-dots"/></svg>`;
      menu.dataset.tip = 'Series Actions';
      menu.onclick = e => { e.stopPropagation(); openDSMenu(e, i); };

      card.append(col, name);
      if (S.mode === 'xy' && S.lockAxis !== 'none' && !isPrim && ds.follow !== false) {
        const tag = document.createElement('span');
        tag.className = 'ds-follow-tag';
        tag.textContent = S.lockAxis.toUpperCase();
        tag.dataset.tip = `Following Primary ${S.lockAxis.toUpperCase()}-Axis`;
        card.appendChild(tag);
      }
      card.append(cnt, eye, menu);
      if (isPrim) {
        const rib = document.createElement('div');
        rib.className = 'ds-ribbon';
        rib.dataset.tip = `Primary ${S.lockAxis.toUpperCase()}-Axis Reference`;
        card.appendChild(rib);
      }
      list.appendChild(card);
    });
  }

  function openDSMenu(ev, idx) {
    const m = $('dsMenu');
    const ds = S.datasets[idx];
    const items = [
      { label: '★ Set as Primary Reference', fn: () => { S.primaryDS = idx; S.lockAxis = S.lockAxis === 'none' ? 'x' : S.lockAxis; $('lockAxis').value = S.lockAxis; toast(`"${ds.name}" is now Primary ${S.lockAxis.toUpperCase()} reference`); renderAll(); } },
      { label: ds.follow === false ? 'Link to Primary Axis' : 'Detach (Independent Axis)', fn: () => { ds.follow = ds.follow === false; renderAll(); } },
      { sep: true },
      { label: 'Duplicate Dataset', fn: () => duplicateDS(idx) },
      { label: 'Copy All Points', fn: () => copyPointsFrom(idx, true) },
      { label: `Paste Points (${S.clipboardPts.length})`, disabled: !S.clipboardPts.length, fn: () => pastePointsInto(idx) },
      { sep: true },
      { label: 'Trace This Color Now', fn: () => { S.activeDS = idx; $('trColor').value = ds.color; $('trName').value = ds.name; traceIntoDataset(ds); } },
      { label: 'Toggle Dashed / Solid', fn: () => { ds.style = ds.style === 'dashed' ? 'solid' : 'dashed'; renderCanvas(); } },
      { label: ds.exportOn === false ? 'Include in Export' : 'Exclude from Export', fn: () => { ds.exportOn = ds.exportOn === false; toast(ds.exportOn ? 'Included in export' : 'Excluded from export'); } },
      { sep: true },
      { label: 'Sort Points X ↑', fn: () => { pushHistory(); ds.pts.sort((a, b) => a.x - b.x); renderAll(); } },
      { label: 'Reverse Order', fn: () => { pushHistory(); ds.pts.reverse(); renderAll(); } },
      { label: 'Move Up', disabled: idx === 0, fn: () => { [S.datasets[idx - 1], S.datasets[idx]] = [S.datasets[idx], S.datasets[idx - 1]]; S.activeDS = idx - 1; renderAll(); } },
      { label: 'Move Down', disabled: idx === S.datasets.length - 1, fn: () => { [S.datasets[idx + 1], S.datasets[idx]] = [S.datasets[idx], S.datasets[idx + 1]]; S.activeDS = idx + 1; renderAll(); } },
      { sep: true },
      { label: 'Clear Points', fn: () => { pushHistory(); ds.pts = []; S.selected.clear(); renderAll(); } },
      { label: 'Delete Dataset', danger: true, disabled: S.datasets.length <= 1, fn: () => deleteDS(idx) }
    ];
    m.innerHTML = '';
    items.forEach(it => {
      if (it.sep) { const d = document.createElement('div'); d.className = 'msep'; m.appendChild(d); return; }
      const b = document.createElement('button');
      b.className = 'mi' + (it.danger ? ' danger' : '');
      b.textContent = it.label;
      b.disabled = !!it.disabled;
      b.onclick = () => { m.style.display = 'none'; it.fn(); };
      m.appendChild(b);
    });
    m.style.display = 'block';
    const r = ev.target.getBoundingClientRect();
    m.style.left = Math.min(window.innerWidth - 230, r.left) + 'px';
    m.style.top = Math.min(window.innerHeight - 360, r.bottom + 4) + 'px';
  }

  function addDS() {
    pushHistory();
    const col = PALETTE[S.datasets.length % PALETTE.length];
    S.datasets.push({
      id: uid(), name: `Series ${S.datasets.length + 1}`, color: col, style: 'solid',
      pts: [], visible: true, locked: false, follow: true, exportOn: true
    });
    S.activeDS = S.datasets.length - 1;
    $('trName').value = active().name;
    $('trColor').value = active().color;
    renderAll();
  }

  function duplicateDS(idx = S.activeDS) {
    pushHistory();
    const src = S.datasets[idx];
    const copy = {
      ...src, id: uid(), name: `${src.name} (copy)`,
      pts: src.pts.map(p => ({ x: p.x, y: p.y }))
    };
    S.datasets.splice(idx + 1, 0, copy);
    S.activeDS = idx + 1;
    toast(`Duplicated "${src.name}"`);
    renderAll();
  }

  function deleteDS(idx = S.activeDS) {
    if (S.datasets.length <= 1) return toast('At least one dataset is required.');
    pushHistory();
    S.datasets.splice(idx, 1);
    S.activeDS = Math.min(S.activeDS, S.datasets.length - 1);
    if (S.primaryDS >= S.datasets.length) S.primaryDS = 0;
    S.selected.clear();
    renderAll();
  }

  function copyPointsFrom(idx = S.activeDS, all = false) {
    const ds = S.datasets[idx];
    const indices = all || !S.selected.size ? ds.pts.map((_, i) => i) : Array.from(S.selected).sort((a, b) => a - b);
    S.clipboardPts = indices.map(i => ({ x: ds.pts[i].x, y: ds.pts[i].y }));
    toast(`Copied ${S.clipboardPts.length} point(s) — switch dataset & press Ctrl+V`);
  }

  function pastePointsInto(idx = S.activeDS) {
    if (!S.clipboardPts.length) return toast('Point clipboard is empty.');
    pushHistory();
    const ds = S.datasets[idx];
    S.selected.clear();
    S.clipboardPts.forEach(p => {
      const pi = addPointRespectingLock(ds, { x: p.x, y: p.y });
      if (idx === S.activeDS && pi >= 0) S.selected.add(pi);
    });
    toast(`Pasted ${S.clipboardPts.length} point(s) into "${ds.name}"`);
    renderAll();
  }

  // ---- Data Table & Stats (specialized columns for non-XY modes; 2D XY untouched!) ----
  function renderTable() {
    const ds = active();
    const cfg = getCfg();
    const tbody = $('dataTbl').querySelector('tbody');
    const thead = $('dataTbl').querySelector('thead');
    const tblNF = $('expNF') ? $('expNF').value : 'auto';
    const tblND = $('expND') ? $('expND').value : 6;
    const dispNF = tblNF === 'exact' ? 'auto' : tblNF;
    const dispND = tblNF === 'exact' ? 6 : tblND;

    tbody.innerHTML = '';
    const dataPts = [];

    if (S.mode === 'pie') {
      thead.innerHTML = '<tr><th>Slice</th><th>Value</th><th>%</th></tr>';
      const slices = S.cal[0] ? CL.Math.pieAngles(S.cal[0], ds.pts, cfg.pieDir, cfg.pieClose, CL.Math.parseValue(cfg.pieTotal, 'linear')) : [];
      slices.forEach(s => {
        dataPts.push({ x: s.index, y: s.value });
        const tr = document.createElement('tr');
        tr.innerHTML = `<td class="idx">${s.index}</td><td>${CL.Math.formatValue(s.value, 'linear', dispNF, dispND)}</td><td>${s.percent.toFixed(2)}%</td>`;
        tbody.appendChild(tr);
      });
    } else if (S.mode === 'tern') {
      thead.innerHTML = `<tr><th>${cfg.ternA || 'A'}</th><th>${cfg.ternB || 'B'}</th><th>${cfg.ternC || 'C'}</th></tr>`;
      ds.pts.forEach((p, i) => {
        const dv = CL.Math.pixelToData(p.x, p.y, S.mode, S.cal, cfg);
        dataPts.push(dv);
        const tr = document.createElement('tr');
        if (S.selected.has(i)) tr.classList.add('sel');
        tr.innerHTML = `<td>${CL.Math.formatValue(dv.x, 'linear', 'auto', 3)}</td><td>${CL.Math.formatValue(dv.y, 'linear', 'auto', 3)}</td><td>${CL.Math.formatValue(dv.z, 'linear', 'auto', 3)}</td>`;
        tr.onclick = () => { S.selected.clear(); S.selected.add(i); updateSelectionBar(); renderCanvas(); renderTable(); };
        tbody.appendChild(tr);
      });
    } else if (S.mode === 'angle') {
      thead.innerHTML = '<tr><th>#</th><th>Angle (°)</th><th>Rad</th></tr>';
      for (let i = 0; i + 2 < ds.pts.length; i += 3) {
        const deg = CL.Math.angleDeg(ds.pts[i], ds.pts[i + 1], ds.pts[i + 2]);
        const idx = Math.floor(i / 3) + 1;
        dataPts.push({ x: idx, y: deg });
        const tr = document.createElement('tr');
        tr.innerHTML = `<td class="idx">${idx}</td><td>${deg.toFixed(2)}°</td><td>${(deg * Math.PI / 180).toFixed(4)}</td>`;
        tbody.appendChild(tr);
      }
    } else if (S.mode === 'barv' || S.mode === 'barh') {
      thead.innerHTML = `<tr><th>Bar</th><th>${S.mode === 'barv' ? 'Height (Y)' : 'Length (X)'}</th></tr>`;
      ds.pts.forEach((p, i) => {
        const dv = CL.Math.pixelToData(p.x, p.y, S.mode, S.cal, cfg);
        const val = S.mode === 'barv' ? dv.y : dv.x;
        const sc = S.mode === 'barv' ? cfg.scaleY : cfg.scaleX;
        dataPts.push({ x: i + 1, y: val });
        const tr = document.createElement('tr');
        if (S.selected.has(i)) tr.classList.add('sel');
        tr.innerHTML = `<td class="idx">${i + 1}</td><td>${CL.Math.formatValue(val, sc, dispNF, dispND)}</td>`;
        tr.onclick = () => { S.selected.clear(); S.selected.add(i); updateSelectionBar(); renderCanvas(); renderTable(); };
        tbody.appendChild(tr);
      });
    } else {
      const xH = S.mode === 'polar' ? 'R' : 'X';
      const yH = S.mode === 'polar' ? `θ (${cfg.polarUnit || 'deg'})` : 'Y';
      thead.innerHTML = `<tr><th>#</th><th>${xH}</th><th>${yH}</th></tr>`;

      ds.pts.forEach((p, i) => {
        const dv = CL.Math.pixelToData(p.x, p.y, S.mode, S.cal, cfg);
        dataPts.push(dv);
        const tr = document.createElement('tr');
        if (S.selected.has(i)) tr.classList.add('sel');
        tr.innerHTML = `<td class="idx">${i + 1}</td><td class="ed" data-c="x">${CL.Math.formatValue(dv.x, cfg.scaleX, dispNF, dispND)}</td><td class="ed" data-c="y">${CL.Math.formatValue(dv.y, cfg.scaleY, dispNF, dispND)}</td>`;
        tr.onclick = e => {
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            S.selected.has(i) ? S.selected.delete(i) : S.selected.add(i);
          } else {
            S.selected.clear();
            S.selected.add(i);
          }
          S.lastSelRow = i;
          updateSelectionBar();
          renderCanvas();
          renderTable();
        };
        tr.ondblclick = e => {
          const td = e.target.closest('td.ed');
          if (!td || S.mode !== 'xy') return;
          const axis = td.dataset.c;
          const oldVal = axis === 'x' ? dv.x : dv.y;
          const inp = document.createElement('input');
          inp.type = 'text'; inp.value = String(oldVal);
          td.innerHTML = ''; td.appendChild(inp); inp.focus(); inp.select();
          const commit = () => {
            const parsed = CL.Math.parseValue(inp.value, axis === 'x' ? cfg.scaleX : cfg.scaleY);
            if (Number.isFinite(parsed)) {
              pushHistory();
              const nx = axis === 'x' ? parsed : dv.x;
              const ny = axis === 'y' ? parsed : dv.y;
              ds.pts[i] = CL.Math.dataToPixelXY(nx, ny, S.cal, cfg);
            }
            renderAll();
          };
          inp.onblur = commit;
          inp.onkeydown = ke => { if (ke.key === 'Enter') inp.blur(); if (ke.key === 'Escape') renderTable(); };
        };
        tbody.appendChild(tr);
      });
    }

    // Stats summary
    const st = CL.Analysis.stats(dataPts);
    $('stPts').textContent = ds.pts.length;
    $('stPeak').textContent = st ? CL.Math.formatValue(st.peak.y, cfg.scaleY, 'auto', 4) : '—';
    $('stRange').textContent = st ? `${CL.Math.formatValue(st.yMin, cfg.scaleY, 'auto', 3)} / ${CL.Math.formatValue(st.yMax, cfg.scaleY, 'auto', 3)}` : '—';
    $('stAuc').textContent = st ? CL.Math.formatValue(st.auc, 'linear', 'auto', 4) : '—';

    // Measure mode summary
    updateMeasureReadout();
  }

  function updateMeasureReadout() {
    const el = $('measureReadout');
    const cfg = getCfg();
    const pts = active().pts;
    if (S.mode === 'dist' && pts.length >= 2 && S.cal.length >= 2) {
      const f = CL.Math.mapScaleFactor(S.cal, cfg);
      let tot = 0;
      for (let i = 1; i < pts.length; i++) tot += CL.Math.distance(pts[i - 1], pts[i]) * f;
      el.innerHTML = `Total Length: <b>${tot.toFixed(3)} ${cfg.mapUnit}</b>`;
    } else if (S.mode === 'angle' && pts.length >= 3) {
      const ang = CL.Math.angleDeg(pts[pts.length - 3], pts[pts.length - 2], pts[pts.length - 1]);
      el.innerHTML = `Angle: <b>${ang.toFixed(2)}°</b>`;
    } else if (S.mode === 'area' && pts.length >= 3 && S.cal.length >= 2) {
      const f = CL.Math.mapScaleFactor(S.cal, cfg);
      const area = CL.Math.polygonArea(pts) * f * f;
      el.innerHTML = `Area: <b>${area.toFixed(3)} ${cfg.mapUnit}²</b>`;
    } else if (S.mode === 'pie' && S.cal[0] && pts.length >= 2) {
      const slices = CL.Math.pieAngles(S.cal[0], pts, cfg.pieDir, cfg.pieClose, CL.Math.parseValue(cfg.pieTotal, 'linear'));
      el.innerHTML = slices.map(s => `Slice ${s.index}: <b>${s.percent.toFixed(1)}%</b>`).join('<br>');
    } else {
      el.textContent = S.cal.length >= 4 ? `Calibrated (${S.calOpts.sharedOrigin ? 'shared origin' : '4-point'})` : 'Not calibrated yet.';
    }
  }

  function updateSelectionBar() {
    const n = S.selected.size;
    $('sel-bar').style.display = n > 0 ? 'flex' : 'none';
    $('selCount').textContent = `${n} selected`;
    $('optScopeHint').textContent = n >= 2 ? `Editing ${n} selected points.` : 'Applies to selected points (2+) or the entire active dataset.';
  }

  function updateStepBadges() {
    $('stLoad').classList.toggle('done', !!S.imgCanvas);
    const calDone = S.mode === 'xy' ? S.cal.length >= 4 :
      S.mode === 'pie' ? S.cal.length >= 1 :
      S.mode === 'tern' ? S.cal.length >= 3 :
      S.mode === 'angle' ? true : S.cal.length >= 2;
    $('stCal').classList.toggle('done', calDone);
    const hasPts = S.datasets.some(d => d.pts.length > 0);
    $('stData').classList.toggle('done', hasPts);
    $('stExport').classList.toggle('done', hasPts && S.cal.length >= 2);
    $('stLockInfo').textContent = S.mode !== 'xy' ? `Mode: ${S.mode.toUpperCase()}` :
      S.lockAxis === 'none' ? 'Lock: Off' : `Lock: ${S.lockAxis.toUpperCase()} Fixed (20% guides)`;
  }

  function renderAll() {
    renderDatasets();
    renderTable();
    renderMiniChart();
    renderCanvas();
    updateSelectionBar();
    updateStepBadges();
    updateUndoUI();
    renderOptionsBar();
    if (S.panel === 'export') updateExportPreview();
  }

  // ---- Selection / Data Edit Operations ----
  function getTargetIndices() {
    const ds = active();
    if (S.selected.size >= 2) return Array.from(S.selected).sort((a, b) => a - b);
    return ds.pts.map((_, i) => i);
  }

  function applyEditOp(fn, label) {
    const ds = active();
    const idxs = getTargetIndices();
    if (idxs.length < 2) return toast('Need at least 2 points.');
    pushHistory();
    const sub = idxs.map(i => ({ x: ds.pts[i].x, y: ds.pts[i].y }));
    const res = fn(sub);
    if (idxs.length === ds.pts.length) {
      ds.pts = res;
    } else if (res.length === idxs.length) {
      // Non-contiguous safe update
      idxs.forEach((origIdx, k) => { ds.pts[origIdx] = res[k]; });
    } else {
      // Contiguous splice replacement
      const start = idxs[0], end = idxs[idxs.length - 1];
      ds.pts.splice(start, end - start + 1, ...res);
      S.selected.clear();
      for (let k = start; k < start + res.length; k++) S.selected.add(k);
    }
    if (label) toast(label);
    renderAll();
  }

  function deleteSelectedPts() {
    if (!S.selected.size) return;
    pushHistory();
    const ds = active();
    ds.pts = ds.pts.filter((_, i) => !S.selected.has(i));
    S.selected.clear();
    renderAll();
    toast('Deleted selected points');
  }

  // ---- Image Lab Operations ----
  function transformImg(fn, label) {
    if (!S.imgCanvas) return toast('Open an image first.');
    const next = fn(S.imgCanvas);
    setWorkingImage(next, false);
    toast(label);
  }

  function applyCrop() {
    if (!S.cropBox || !S.imgCanvas) return toast('Drag a crop rectangle first using Crop (C).');
    const x1 = Math.max(0, Math.round(Math.min(S.cropBox.x1, S.cropBox.x2)));
    const y1 = Math.max(0, Math.round(Math.min(S.cropBox.y1, S.cropBox.y2)));
    const x2 = Math.min(S.imgCanvas.width, Math.round(Math.max(S.cropBox.x1, S.cropBox.x2)));
    const y2 = Math.min(S.imgCanvas.height, Math.round(Math.max(S.cropBox.y1, S.cropBox.y2)));
    if (x2 - x1 < 10 || y2 - y1 < 10) return toast('Crop box is too small.');
    transformImg(src => {
      const c = document.createElement('canvas');
      c.width = x2 - x1; c.height = y2 - y1;
      c.getContext('2d').drawImage(src, x1, y1, c.width, c.height, 0, 0, c.width, c.height);
      return c;
    }, 'Image cropped');
    runAutoDetectAxes(true);
  }

  function applyPixelFilter(type) {
    if (!S.imgCanvas) return toast('Open an image first.');
    const c = cloneCanvas(S.imgCanvas);
    const g = c.getContext('2d', { willReadFrequently: true });
    const img = g.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    const thr = Number($('imgThr').value) || 150;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gr = d[i + 1], b = d[i + 2];
      const l = 0.299 * r + 0.587 * gr + 0.114 * b;
      const sat = Math.max(r, gr, b) - Math.min(r, gr, b);
      if (type === 'grid') {
        if (sat < 22 && l > 155) { d[i] = d[i + 1] = d[i + 2] = 255; }
      } else if (type === 'gray') {
        d[i] = d[i + 1] = d[i + 2] = l;
      } else if (type === 'invert') {
        d[i] = 255 - r; d[i + 1] = 255 - gr; d[i + 2] = 255 - b;
      } else if (type === 'thr') {
        const v = l < thr ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = v;
      } else if (type === 'contrast') {
        d[i] = Math.max(0, Math.min(255, (r - 128) * 1.45 + 128));
        d[i + 1] = Math.max(0, Math.min(255, (gr - 128) * 1.45 + 128));
        d[i + 2] = Math.max(0, Math.min(255, (b - 128) * 1.45 + 128));
      }
    }
    g.putImageData(img, 0, 0);
    S.imgCanvas = c;
    renderCanvas();
    toast(`Applied filter: ${type}`);
  }

  // ---- Canvas Pointer Interactions ----
  function findCalHandle(pt) {
    if (!S.showAxisLabels) return -1;
    const screenScale = S.zoom <= 1 ? 1 : Math.max(0.55, 1 / Math.sqrt(S.zoom));
    const tol = (10 * screenScale) / S.zoom;
    for (let i = S.cal.length - 1; i >= 0; i--) {
      if (Math.hypot(S.cal[i].x - pt.x, S.cal[i].y - pt.y) <= tol) return i;
    }
    return -1;
  }
  function findPoint(pt, ds = active()) {
    const tol = 9 / S.zoom;
    let best = -1, bd = tol;
    ds.pts.forEach((p, i) => {
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (d <= bd) { bd = d; best = i; }
    });
    return best;
  }

  function paintMaskAt(pt) {
    if (!S.maskCanvas) return;
    const g = S.maskCanvas.getContext('2d');
    g.save();
    g.globalCompositeOperation = S.maskMode === 'erase' ? 'destination-out' : 'source-over';
    g.fillStyle = '#e11d48';
    g.beginPath();
    g.arc(pt.x, pt.y, S.brushSize * 0.5, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  function erasePtsAt(pt) {
    const ds = active();
    if (S.delMode === 'single') {
      const pi = findPoint(pt, ds);
      if (pi >= 0) { ds.pts.splice(pi, 1); S.selected.delete(pi); renderAll(); }
      return;
    }
    const rad = S.brushSize * 0.5;
    const before = ds.pts.length;
    ds.pts = ds.pts.filter(p => Math.hypot(p.x - pt.x, p.y - pt.y) > rad);
    if (ds.pts.length !== before) { S.selected.clear(); renderAll(); }
  }

  function smoothBrushAt(pt) {
    const ds = active();
    const rad = S.brushSize * 0.55;
    const strength = Math.min(0.85, S.brushStrength * 0.14);
    const startI = S.smoothLockEnds ? 1 : 0;
    const endI = S.smoothLockEnds ? ds.pts.length - 1 : ds.pts.length;
    for (let pass = 0; pass < S.smoothPasses; pass++) {
      for (let i = startI; i < endI; i++) {
        if (Math.hypot(ds.pts[i].x - pt.x, ds.pts[i].y - pt.y) <= rad) {
          const prev = ds.pts[Math.max(0, i - 1)].y;
          const next = ds.pts[Math.min(ds.pts.length - 1, i + 1)].y;
          ds.pts[i].y = ds.pts[i].y * (1 - strength) + (prev + next) * 0.5 * strength;
        }
      }
    }
    renderCanvas(); renderMiniChart();
  }

  function magnetBrushAt(pt) {
    if (!S.imgCanvas) return;
    const ds = active();
    const rad = S.brushSize * 0.65;
    const pull = Math.max(0.2, Math.min(1, S.magnetStrength / 100));
    for (let i = 0; i < ds.pts.length; i++) {
      if (Math.hypot(ds.pts[i].x - pt.x, ds.pts[i].y - pt.y) <= rad) {
        const sn = CL.Vision.snapPointToCurve(S.imgCanvas, ds.pts[i], { color: ds.color, radius: S.snapRadius, tolerance: S.magnetTol });
        const blended = {
          x: ds.pts[i].x + (sn.x - ds.pts[i].x) * pull,
          y: ds.pts[i].y + (sn.y - ds.pts[i].y) * pull
        };
        ds.pts[i] = constrainPoint(blended, ds);
      }
    }
    renderCanvas(); renderMiniChart();
  }

  cv.addEventListener('pointerdown', e => {
    if (!S.imgCanvas) return;
    const rect = cv.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const pt = screenToImg(sx, sy);
    S.mouseCanvas = pt;

    // Pan with Hand, Spacebar, or Middle Mouse
    if (S.tool === 'hand' || S.spaceDown || e.button === 1) {
      S.drag = { type: 'pan', sx, sy, px: S.panX, py: S.panY };
      cv.style.cursor = 'grabbing';
      cv.setPointerCapture(e.pointerId);
      return;
    }

    // Right click deletes nearest point
    if (e.button === 2) {
      const pi = findPoint(pt);
      if (pi >= 0) { pushHistory(); active().pts.splice(pi, 1); S.selected.delete(pi); renderAll(); }
      return;
    }

    // Always allow dragging calibration markers from Select / Edit / Cal tools
    if (['select', 'edit', 'cal'].includes(S.tool)) {
      const ci = findCalHandle(pt);
      if (ci >= 0) {
        pushHistory();
        S.drag = { type: 'cal', idx: ci };
        cv.setPointerCapture(e.pointerId);
        return;
      }
    }

    // ---- Calibration click placement ----
    if (S.tool === 'cal') {
      pushHistory();
      if (S.mode === 'xy') {
        if (S.calOpts.sharedOrigin) {
          if (S.calStep === 0 || S.cal.length >= 4) {
            S.cal = [{ x: pt.x, y: pt.y }];
            S.calStep = 1;
            setStatus('Origin (X1 = Y1) placed. Now click X2 along the horizontal X axis.');
          } else if (S.calStep === 1) {
            const origin = { x: S.cal[0].x, y: S.cal[0].y };
            const pX2 = { x: pt.x, y: S.calOpts.parallelX ? origin.y : pt.y };
            S.cal = [origin, pX2, { x: origin.x, y: origin.y }];
            S.calStep = 2;
            setStatus('X2 placed. Now click Y2 along the vertical Y axis.');
          } else {
            const origin = S.cal[0];
            const pY2 = { x: S.calOpts.parallelY ? origin.x : pt.x, y: pt.y };
            S.cal = [origin, S.cal[1], { x: origin.x, y: origin.y }, pY2];
            S.calStep = 0;
            S.frame = CL.Math.getCalBounds(S.cal);
            toast('Axes calibrated!');
            setStatus('Calibration complete! Pick a color or press Trace Active Line.');
            setTool('add');
          }
        } else {
          if (S.cal.length >= 4) S.cal = [];
          S.cal.push({ x: pt.x, y: pt.y });
          S.cal = CL.Math.applyCalibrationConstraints(S.cal, S.cal.length - 1, S.calOpts);
          if (S.cal.length === 4) { S.frame = CL.Math.getCalBounds(S.cal); toast('Axes calibrated!'); setTool('add'); }
        }
      } else {
        const maxC = S.mode === 'tern' ? 3 : S.mode === 'pie' ? 1 : 2;
        if (S.cal.length >= maxC) S.cal = [];
        S.cal.push({ x: pt.x, y: pt.y });
        if (S.cal.length === maxC) { toast('Reference calibrated!'); setTool('add'); }
      }
      renderAll();
      return;
    }

    // ---- Eyedropper ----
    if (S.tool === 'pick') {
      const hex = sampleColorHex(pt.x, pt.y);
      active().color = hex;
      $('trColor').value = hex;
      $('barColor').value = hex;
      toast(`Picked color ${hex.toUpperCase()}`);
      renderAll();
      return;
    }

    // ---- Magic Trace Wand ----
    if (S.tool === 'wand') {
      traceIntoDataset(active(), pt);
      return;
    }

    // ---- Add Point ----
    if (S.tool === 'add') {
      pushHistory();
      let p = S.snapLive ? CL.Vision.snapPointToCurve(S.imgCanvas, pt, { color: active().color, radius: S.snapRadius }) : pt;
      addPointRespectingLock(active(), p);
      renderAll();
      return;
    }

    // ---- Edit Node ----
    if (S.tool === 'edit') {
      const pi = findPoint(pt);
      if (pi >= 0) {
        if (e.altKey || e.ctrlKey) { pushHistory(); active().pts.splice(pi, 1); S.selected.delete(pi); renderAll(); return; }
        pushHistory();
        S.selected.clear(); S.selected.add(pi);
        S.drag = { type: 'pt', idx: pi };
        cv.setPointerCapture(e.pointerId);
        renderAll();
        return;
      }
      // Click on segment inserts a new node
      const pts = active().pts;
      let bestSeg = -1, bestD = 9 / S.zoom, bestP = null;
      for (let i = 0; i < pts.length - 1; i++) {
        const pr = CL.Math.pointToSegmentDist(pt, pts[i], pts[i + 1]);
        if (pr.d < bestD) { bestD = pr.d; bestSeg = i + 1; bestP = { x: pr.x, y: pr.y }; }
      }
      if (bestSeg >= 0) {
        pushHistory();
        const cp = constrainPoint(bestP, active());
        pts.splice(bestSeg, 0, cp);
        S.selected.clear(); S.selected.add(bestSeg);
        S.drag = { type: 'pt', idx: bestSeg };
        cv.setPointerCapture(e.pointerId);
        renderAll();
      }
      return;
    }

    // ---- Select & Group Move ----
    if (S.tool === 'select') {
      const pi = findPoint(pt);
      if (pi >= 0) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          S.selected.has(pi) ? S.selected.delete(pi) : S.selected.add(pi);
          updateSelectionBar(); renderCanvas(); renderTable();
          return;
        }
        if (!S.selected.has(pi)) { S.selected.clear(); S.selected.add(pi); }
        pushHistory();
        const startPts = {};
        S.selected.forEach(idx => startPts[idx] = { x: active().pts[idx].x, y: active().pts[idx].y });
        S.drag = { type: 'group', origin: pt, startPts };
        cv.setPointerCapture(e.pointerId);
        renderCanvas(); updateSelectionBar();
        return;
      }
      // Start marquee selection box
      if (!e.shiftKey) S.selected.clear();
      S.marquee = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
      S.drag = { type: 'marquee' };
      cv.setPointerCapture(e.pointerId);
      return;
    }

    // ---- Lasso Select ----
    if (S.tool === 'lasso') {
      if (!e.shiftKey) S.selected.clear();
      S.lassoPts = [pt];
      S.drag = { type: 'lasso' };
      cv.setPointerCapture(e.pointerId);
      return;
    }

    // ---- Pen Curve Fill ----
    if (S.tool === 'pen') {
      S.penAnchors.push(pt);
      renderCanvas();
      return;
    }

    // ---- Redraw Stretch ----
    if (S.tool === 'redraw') {
      pushHistory();
      S.redrawPts = [pt];
      S.drag = { type: 'redraw' };
      cv.setPointerCapture(e.pointerId);
      return;
    }

    // ---- Brushes ----
    if (S.tool === 'mask') { S.drag = { type: 'mask' }; paintMaskAt(pt); renderCanvas(); cv.setPointerCapture(e.pointerId); return; }
    if (S.tool === 'del') { pushHistory(); S.drag = { type: 'del' }; erasePtsAt(pt); cv.setPointerCapture(e.pointerId); return; }
    if (S.tool === 'smoothb') { pushHistory(); S.drag = { type: 'smoothb' }; smoothBrushAt(pt); cv.setPointerCapture(e.pointerId); return; }
    if (S.tool === 'magnet') { pushHistory(); S.drag = { type: 'magnet' }; magnetBrushAt(pt); cv.setPointerCapture(e.pointerId); return; }

    // ---- ROI & Crop ----
    if (S.tool === 'roi') { S.roi = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y }; S.drag = { type: 'roi', start: pt }; cv.setPointerCapture(e.pointerId); return; }
    if (S.tool === 'crop') { S.cropBox = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y }; S.drag = { type: 'crop', start: pt }; cv.setPointerCapture(e.pointerId); return; }
  });

  cv.addEventListener('pointermove', e => {
    if (!S.imgCanvas) return;
    const rect = cv.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const pt = screenToImg(sx, sy);
    S.mouseCanvas = pt;
    S.mouseScreen = { x: sx, y: sy };

    const cfg = getCfg();
    const dv = CL.Math.pixelToData(pt.x, pt.y, S.mode, S.cal, cfg);
    $('stCursor').textContent = S.cal.length >= 2
      ? `x: ${CL.Math.formatValue(dv.x, cfg.scaleX, 'auto', 4)}  y: ${CL.Math.formatValue(dv.y, cfg.scaleY, 'auto', 4)}`
      : `px: ${Math.round(pt.x)}, ${Math.round(pt.y)}`;
    updateLoupe(pt);

    if (!S.drag) {
      if (['mask', 'smoothb', 'magnet', 'del'].includes(S.tool)) renderCanvas();
      return;
    }

    if (S.drag.type === 'pan') {
      S.panX = S.drag.px + (sx - S.drag.sx);
      S.panY = S.drag.py + (sy - S.drag.sy);
      renderCanvas();
    } else if (S.drag.type === 'cal') {
      S.cal[S.drag.idx] = { x: pt.x, y: pt.y };
      if (S.mode === 'xy') {
        S.cal = CL.Math.applyCalibrationConstraints(S.cal, S.drag.idx, S.calOpts);
        S.frame = CL.Math.getCalBounds(S.cal);
      }
      renderCanvas(); renderTable(); renderMiniChart();
    } else if (S.drag.type === 'pt') {
      const p = S.snapLive ? CL.Vision.snapPointToCurve(S.imgCanvas, pt, { color: active().color, radius: S.snapRadius }) : pt;
      active().pts[S.drag.idx] = constrainPoint(p, active());
      renderCanvas(); renderMiniChart();
    } else if (S.drag.type === 'group') {
      const dx = pt.x - S.drag.origin.x, dy = pt.y - S.drag.origin.y;
      const ds = active();
      S.selected.forEach(idx => {
        const base = S.drag.startPts[idx];
        // Respect Fixed axis when dragging selected points on follower datasets
        if (isFollower(ds)) {
          ds.pts[idx] = S.lockAxis === 'x' ? { x: base.x, y: base.y + dy } : { x: base.x + dx, y: base.y };
        } else {
          ds.pts[idx] = { x: base.x + dx, y: base.y + dy };
        }
      });
      renderCanvas(); renderMiniChart();
    } else if (S.drag.type === 'marquee') {
      S.marquee.x2 = pt.x; S.marquee.y2 = pt.y;
      renderCanvas();
    } else if (S.drag.type === 'lasso') {
      S.lassoPts.push(pt);
      renderCanvas();
    } else if (S.drag.type === 'redraw') {
      const last = S.redrawPts[S.redrawPts.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) S.redrawPts.push(pt);
      renderCanvas();
    } else if (S.drag.type === 'mask') { paintMaskAt(pt); renderCanvas(); }
    else if (S.drag.type === 'del') { erasePtsAt(pt); }
    else if (S.drag.type === 'smoothb') { smoothBrushAt(pt); }
    else if (S.drag.type === 'magnet') { magnetBrushAt(pt); }
    else if (S.drag.type === 'roi') {
      S.roi = { x1: Math.min(S.drag.start.x, pt.x), y1: Math.min(S.drag.start.y, pt.y), x2: Math.max(S.drag.start.x, pt.x), y2: Math.max(S.drag.start.y, pt.y) };
      renderCanvas();
    } else if (S.drag.type === 'crop') {
      S.cropBox = { x1: Math.min(S.drag.start.x, pt.x), y1: Math.min(S.drag.start.y, pt.y), x2: Math.max(S.drag.start.x, pt.x), y2: Math.max(S.drag.start.y, pt.y) };
      renderCanvas();
    }
  });

  cv.addEventListener('pointerup', () => {
    if (!S.drag) return;
    if (S.drag.type === 'marquee' && S.marquee) {
      const x1 = Math.min(S.marquee.x1, S.marquee.x2), x2 = Math.max(S.marquee.x1, S.marquee.x2);
      const y1 = Math.min(S.marquee.y1, S.marquee.y2), y2 = Math.max(S.marquee.y1, S.marquee.y2);
      active().pts.forEach((p, i) => {
        if (p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2) S.selected.add(i);
      });
      S.marquee = null;
    } else if (S.drag.type === 'lasso' && S.lassoPts.length > 2) {
      active().pts.forEach((p, i) => {
        if (CL.Math.pointInPolygon(p, S.lassoPts)) S.selected.add(i);
      });
      S.lassoPts = [];
    } else if (S.drag.type === 'redraw' && S.redrawPts.length > 1) {
      const ds = active();
      let rd = S.redrawPts.slice().sort((a, b) => a.x - b.x);
      if (S.redrawSnap && S.imgCanvas) {
        rd = rd.map(p => CL.Vision.snapPointToCurve(S.imgCanvas, p, { color: ds.color, radius: S.snapRadius, tolerance: S.magnetTol }));
      }
      if (S.redrawSmooth > 0) rd = CL.Analysis.smoothGaussian(rd, S.redrawSmooth);
      const rx0 = rd[0].x, rx1 = rd[rd.length - 1].x;
      if (isFollower(ds) && S.lockAxis === 'x') {
        // Update follower strictly at primary's X positions inside drawn stretch!
        for (const pp of primary().pts) {
          if (pp.x >= rx0 && pp.x <= rx1) {
            const ny = CL.Analysis.interpAtX(rd, pp.x);
            if (Number.isFinite(ny)) addPointRespectingLock(ds, { x: pp.x, y: ny });
          }
        }
      } else {
        const kept = ds.pts.filter(p => p.x < rx0 || p.x > rx1);
        const count = Math.max(3, Math.round((rx1 - rx0) / Math.max(2, S.redrawSpacing)));
        const sm = CL.Analysis.resampleSmart(rd, count);
        ds.pts = [...kept, ...sm].sort((a, b) => a.x - b.x);
      }
      S.redrawPts = [];
      toast('Replaced curve section smoothly');
    } else if (S.drag.type === 'pan') {
      cv.style.cursor = S.tool === 'hand' ? 'grab' : 'crosshair';
    }
    S.drag = null;
    renderAll();
  });

  cv.addEventListener('pointerleave', () => { $('loupe-box').style.display = 'none'; });
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => {
    if (!S.imgCanvas) return;
    e.preventDefault();
    const rect = cv.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.18 : 1 / 1.18, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  // ---- Rich Floating Hover Tooltips ----
  const tip = $('tooltip');
  document.addEventListener('pointerover', e => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.style.display = 'none'; return; }
    const title = el.dataset.tip || '';
    const key = el.dataset.key || '';
    const desc = el.dataset.desc || '';
    tip.innerHTML = `<div class="tt-head"><span>${title}</span>${key ? `<span class="tt-key">${key}</span>` : ''}</div>${desc ? `<div class="tt-desc">${desc}</div>` : ''}`;
    tip.style.display = 'block';
    positionTip(e);
  });
  document.addEventListener('pointermove', e => { if (tip.style.display === 'block') positionTip(e); });
  document.addEventListener('pointerout', e => { if (!e.relatedTarget || !e.relatedTarget.closest || !e.relatedTarget.closest('[data-tip]')) tip.style.display = 'none'; });
  function positionTip(e) {
    const x = Math.min(window.innerWidth - 275, e.clientX + 14);
    const y = Math.min(window.innerHeight - 90, e.clientY + 14);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }

  // ---- Comprehensive Keyboard Shortcuts ----
  function stepSmoothness(delta) {
    const el = S.panel === 'trace' || S.tool === 'wand' ? $('trSmooth') : $('smStrength');
    const min = Number(el.min) || 0, max = Number(el.max) || 10;
    const next = Math.max(min, Math.min(max, Number((Number(el.value) + delta).toFixed(1))));
    el.value = next;
    el.dispatchEvent(new Event('input'));
    toast(`Smoothness: ${next}`, 950);
  }
  function stepTolerance(delta) {
    const el = $('trTol');
    const next = Math.max(15, Math.min(160, Number(el.value) + delta));
    el.value = next;
    if ($('obTol')) $('obTol').value = next;
    toast(`Color Tolerance: ${next}`, 950);
  }
  function stepPoints(delta) {
    const el = S.panel === 'trace' || S.tool === 'wand' ? $('trCount') : $('resCount');
    const next = Math.max(2, Math.min(2000, Number(el.value) + delta));
    el.value = next;
    el.dispatchEvent(new Event('input'));
    toast(`Target Points: ${next}`, 950);
  }
  function stepBrush(delta) {
    S.brushSize = Math.max(4, Math.min(80, S.brushSize + delta));
    $('maskBrushSize').value = S.brushSize;
    $('maskBrushLbl').textContent = S.brushSize + 'px';
    if ($('obBrush')) { $('obBrush').value = S.brushSize; if ($('obBrushV')) $('obBrushV').textContent = S.brushSize + 'px'; }
    renderCanvas();
    toast(`Brush Size: ${S.brushSize}px`, 900);
  }

  document.addEventListener('keydown', e => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
    const mod = e.ctrlKey || e.metaKey;
    const kLow = e.key.toLowerCase();

    // Always-available shortcut modal toggle
    if (e.key === '?' || (mod && e.key === '/')) {
      if (!typing || e.key === '/' || $('shortcutsDlg').open) {
        e.preventDefault();
        openShortcutsModal();
        return;
      }
    }
    if (e.key === 'Escape') {
      if ($('shortcutsDlg').open) { closeModal($('shortcutsDlg')); return; }
      if ($('allPlotDlg').open) { closeModal($('allPlotDlg')); return; }
      S.selected.clear(); S.penAnchors = [];
      $('dsMenu').style.display = 'none'; $('typeMenu').style.display = 'none';
      updateSelectionBar(); renderCanvas(); renderTable();
      return;
    }

    if (e.code === 'Space' && !typing) { S.spaceDown = true; cv.style.cursor = 'grab'; return; }

    // Global Ctrl/Cmd actions
    if (mod && kLow === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && kLow === 'y') { e.preventDefault(); redo(); return; }
    if (mod && kLow === 'o') { e.preventDefault(); $('imgInput').click(); return; }
    if (mod && kLow === 's') { e.preventDefault(); e.shiftKey ? saveOverlayPng() : saveProject(); return; }
    if (mod && kLow === 'e') { e.preventDefault(); e.shiftKey ? openAllPlotDialog() : $('btnDownload').click(); return; }
    if (mod && e.key === '[') { e.preventDefault(); toggleDataDock(); return; }
    if (mod && e.key === ']') { e.preventDefault(); toggleInspDock(); return; }
    if (e.key === 'F1') { e.preventDefault(); runAutoDetectAxes(false); return; }

    if (typing) return;

    // Ctrl+Shift / Ctrl+Alt shortcuts (avoid browser-reserved Ctrl+Shift+N/T/D!)
    if (mod && e.altKey && kLow === 't') { e.preventDefault(); traceAllColors(); return; }
    if (mod && e.shiftKey && kLow === 'm') { e.preventDefault(); $('btnApplySmooth').click(); return; }
    if (mod && e.shiftKey && kLow === 'k') { e.preventDefault(); $('btnDespike').click(); return; }
    if (mod && e.shiftKey && kLow === 'a') { e.preventDefault(); S.selected.clear(); updateSelectionBar(); renderCanvas(); renderTable(); return; }
    if (mod && kLow === 'a') { e.preventDefault(); active().pts.forEach((_, i) => S.selected.add(i)); updateSelectionBar(); renderCanvas(); renderTable(); return; }
    if (mod && kLow === 'i') {
      e.preventDefault();
      const next = new Set();
      active().pts.forEach((_, i) => { if (!S.selected.has(i)) next.add(i); });
      S.selected = next; updateSelectionBar(); renderCanvas(); renderTable();
      return;
    }
    if (mod && kLow === 'c' && S.selected.size) { e.preventDefault(); copyPointsFrom(S.activeDS); return; }
    if (mod && kLow === 'v' && S.clipboardPts.length) { e.preventDefault(); pastePointsInto(S.activeDS); return; }

    // Alt shortcuts (browser-safe, never trigger Incognito / Reopen Tab / Bookmark All)
    if (e.altKey && !mod) {
      if (kLow === 'n') { e.preventDefault(); addDS(); return; }
      if (kLow === 't') { e.preventDefault(); traceIntoDataset(active()); return; }
      if (kLow === 'd') { e.preventDefault(); e.shiftKey ? duplicateDS(S.activeDS) : runAutoDetectAxes(false); return; }
      if (kLow === 'x') {
        e.preventDefault();
        const next = S.lockAxis === 'x' ? 'y' : S.lockAxis === 'y' ? 'none' : 'x';
        S.lockAxis = next; $('lockAxis').value = next;
        toast(`Axis Lock: ${next === 'none' ? 'Off' : next.toUpperCase() + ' Fixed'}`);
        renderAll(); return;
      }
      if (kLow === 's') { e.preventDefault(); syncFollowersToPrimary(); return; }
      if (kLow === 'r') { e.preventDefault(); applyEditOp(pts => pts.slice().reverse(), 'Reversed order'); return; }
      if (kLow === 'v') { e.preventDefault(); $('btnFlipV').click(); return; }
      if (kLow === 'h') { e.preventDefault(); $('btnFlipH').click(); return; }
      if (e.key === '[') { e.preventDefault(); stepTolerance(-5); return; }
      if (e.key === ']') { e.preventDefault(); stepTolerance(+5); return; }
      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < S.datasets.length) {
          e.preventDefault();
          S.activeDS = idx; S.selected.clear();
          $('trName').value = active().name; $('trColor').value = active().color;
          renderAll();
          toast(`Dataset: ${active().name}`, 900);
        }
        return;
      }
    }

    // Tab cycles datasets
    if (e.key === 'Tab') {
      e.preventDefault();
      if (S.datasets.length > 1) {
        S.activeDS = (S.activeDS + (e.shiftKey ? -1 : 1) + S.datasets.length) % S.datasets.length;
        S.selected.clear();
        $('trName').value = active().name; $('trColor').value = active().color;
        renderAll();
        toast(`Dataset: ${active().name}`, 900);
      }
      return;
    }

    // Live value adjustments
    if (e.key === '{' || (e.shiftKey && e.key === '[')) { e.preventDefault(); stepSmoothness(-0.5); return; }
    if (e.key === '}' || (e.shiftKey && e.key === ']')) { e.preventDefault(); stepSmoothness(+0.5); return; }
    if (e.key === '[' && !mod && !e.altKey) { e.preventDefault(); stepBrush(-4); return; }
    if (e.key === ']' && !mod && !e.altKey) { e.preventDefault(); stepBrush(+4); return; }
    if (e.key === ',' || e.key === '<') { e.preventDefault(); stepPoints(e.shiftKey ? -20 : -5); return; }
    if (e.key === '.' || e.key === '>') { e.preventDefault(); stepPoints(e.shiftKey ? +20 : +5); return; }
    if (e.key === '\\') { e.preventDefault(); toggleZenCanvas(); return; }

    // Switch Studio Panels (1 - 6)
    const panelKeys = { '1': 'axes', '2': 'trace', '3': 'sets', '4': 'dataopt', '5': 'image', '6': 'export' };
    if (panelKeys[e.key] && !mod && !e.altKey) { setPanel(panelKeys[e.key], true); return; }

    // Delete / Enter
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (S.tool === 'pen' && S.penAnchors.length) { S.penAnchors.pop(); renderCanvas(); }
      else if (S.selected.size) { e.preventDefault(); deleteSelectedPts(); }
      return;
    }
    if (e.key === 'Enter' && S.tool === 'pen' && S.penAnchors.length >= 2) { commitPenFill(); return; }

    // Arrow key nudge for selected points (Shift = 10x)
    if (S.selected.size && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      pushHistory();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const ds = active();
      S.selected.forEach(i => {
        if (isFollower(ds)) ds.pts[i] = S.lockAxis === 'x' ? { x: ds.pts[i].x, y: ds.pts[i].y + dy } : { x: ds.pts[i].x + dx, y: ds.pts[i].y };
        else ds.pts[i] = { x: ds.pts[i].x + dx, y: ds.pts[i].y + dy };
      });
      renderAll();
      return;
    }

    // View toggles
    if (!mod && !e.altKey) {
      if (kLow === 'o') { $('btnOverlay').click(); return; }
      if (kLow === 'g') { $('btnRefGuides').click(); return; }
      if (kLow === 'n') { $('btnAxisLabels').click(); return; }
      if (kLow === 't') { $('btnTheme').click(); return; }
      if (kLow === 'f') { toggleFullscreen(); return; }
    }

    // Tool single-key shortcuts
    const k = e.key.toUpperCase();
    for (const [tid, m] of Object.entries(TOOL_META)) {
      if (m.key === k) { setTool(tid); return; }
    }
    if (e.key === '+' || e.key === '=') zoomBy(1.25);
    if (e.key === '-') zoomBy(1 / 1.25);
    if (e.key === '0') fitImage();
  });
  document.addEventListener('keyup', e => {
    if (e.code === 'Space') { S.spaceDown = false; setTool(S.tool); }
  });

  // Paste image directly from clipboard (Ctrl+V when not pasting points)
  document.addEventListener('paste', e => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const it of items) {
      if (it.type.startsWith('image/')) {
        const blob = it.getAsFile();
        const r = new FileReader();
        r.onload = () => loadImageSrc(r.result, 'pasted-plot.png');
        r.readAsDataURL(blob);
        e.preventDefault();
        return;
      }
    }
  });

  // Drag & Drop image
  const dz = $('dropzone');
  ['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
  document.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) {
      const r = new FileReader();
      r.onload = () => loadImageSrc(r.result, f.name);
      r.readAsDataURL(f);
    }
  });
  dz.onclick = () => $('imgInput').click();

  // ---- Project Save / Load & Annotated PNG ----
  function saveProject() {
    if (!S.imgCanvas) return toast('Nothing to save yet.');
    const proj = {
      app: 'TraceLab',
      version: 1,
      name: S.imgName,
      mode: S.mode,
      imageDataUrl: S.imgCanvas.toDataURL('image/png'),
      cal: S.cal,
      frame: S.frame,
      calOpts: S.calOpts,
      cfg: getCfg(),
      lockAxis: S.lockAxis,
      primaryDS: S.primaryDS,
      activeDS: S.activeDS,
      datasets: S.datasets
    };
    CL.Export.downloadBlob(JSON.stringify(proj), `${S.imgName}.tracelab.json`, 'application/json');
    toast('Project saved!');
  }

  function loadProjectFile(file) {
    const r = new FileReader();
    r.onload = () => {
      try {
        const p = JSON.parse(r.result);
        if (!p.imageDataUrl) return toast('Invalid TraceLab project file.');
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width; c.height = img.height;
          c.getContext('2d').drawImage(img, 0, 0);
          S.origCanvas = cloneCanvas(c);
          S.imgCanvas = c;
          S.maskCanvas = document.createElement('canvas');
          S.maskCanvas.width = c.width; S.maskCanvas.height = c.height;
          S.imgName = p.name || 'plot';
          S.mode = p.mode || 'xy';
          S.cal = p.cal || [];
          S.frame = p.frame || null;
          S.calOpts = p.calOpts || S.calOpts;
          S.datasets = p.datasets || S.datasets;
          S.lockAxis = p.lockAxis || 'x';
          S.primaryDS = p.primaryDS || 0;
          S.activeDS = p.activeDS || 0;
          if (p.cfg) {
            ['valX1', 'valX2', 'valY1', 'valY2'].forEach((id, i) => $(id).value = p.cfg[['x1', 'x2', 'y1', 'y2'][i]] || '');
            if (p.cfg.scaleX) $('scaleX').value = p.cfg.scaleX;
            if (p.cfg.scaleY) $('scaleY').value = p.cfg.scaleY;
          }
          $('dropzone').style.display = 'none';
          $('stImgDim').textContent = `${c.width} × ${c.height} px`;
          resizeCanvas(); fitImage(); renderAll();
          toast('Project loaded!');
        };
        img.src = p.imageDataUrl;
      } catch (err) { toast('Failed to parse project file.'); }
    };
    r.readAsText(file);
  }

  function saveOverlayPng() {
    if (!S.imgCanvas) return toast('Open an image first.');
    const out = cloneCanvas(S.imgCanvas);
    const g = out.getContext('2d');
    if (S.showRefGuides && S.mode === 'xy' && S.lockAxis !== 'none' && primary().pts.length) {
      const b = S.frame || { left: 0, right: out.width, top: 0, bottom: out.height };
      const rgb = CL.Vision.hexToRgb(primary().color);
      g.strokeStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},0.20)`;
      g.lineWidth = 1;
      g.beginPath();
      primary().pts.forEach(p => {
        if (S.lockAxis === 'x') { g.moveTo(p.x, b.top); g.lineTo(p.x, b.bottom); }
        else { g.moveTo(b.left, p.y); g.lineTo(b.right, p.y); }
      });
      g.stroke();
    }
    S.datasets.forEach(ds => {
      if (ds.visible === false || ds.pts.length < 2) return;
      g.save();
      g.strokeStyle = ds.color;
      g.lineWidth = 2.4;
      if (ds.style === 'dashed') g.setLineDash([7, 4]);
      g.beginPath();
      g.moveTo(ds.pts[0].x, ds.pts[0].y);
      for (let i = 1; i < ds.pts.length; i++) g.lineTo(ds.pts[i].x, ds.pts[i].y);
      g.stroke();
      g.restore();
    });
    out.toBlob(blob => CL.Export.downloadBlob(blob, `${S.imgName}-traced.png`, 'image/png'));
    toast('Saved annotated PNG!');
  }

  // ---- Export Preview (visual combined plot of all exported datasets!) ----
  function updateExportPreview() {
    const fmt = $('expFmt').value;
    const opts = {
      fmt,
      sep: $('expSep').value,
      sort: $('expSort').value,
      nf: $('expNF').value,
      nd: $('expND').value
    };
    const res = CL.Export.build(S.datasets, S.mode, S.cal, getCfg(), opts);
    const activeSets = S.datasets.filter(d => d.exportOn !== false && d.pts && d.pts.length > 0);
    const totalPts = activeSets.reduce((a, d) => a + d.pts.length, 0);
    const metaEl = $('expPreviewMeta');
    if (metaEl) metaEl.textContent = totalPts ? `(${activeSets.length} series · ${totalPts} pts)` : '(empty)';

    const epc = $('expPreviewChart');
    if (epc) {
      drawCombinedPlot(epc, epc.getContext('2d'), {
        large: false,
        showAxesTicks: true,
        exportOnly: true,
        sort: opts.sort
      });
    }
    const leg = $('expPlotLegend');
    if (leg) {
      leg.innerHTML = '';
      if (!activeSets.length) {
        leg.innerHTML = '<span>No exported series yet.</span>';
      } else {
        activeSets.forEach(ds => {
          const item = document.createElement('span');
          item.style.cssText = 'display:inline-flex;align-items:center;gap:4px';
          const dash = ds.style === 'dashed' ? 'border-top:2px dashed ' + ds.color : 'height:2.5px;background:' + ds.color;
          item.innerHTML = `<span style="width:11px;display:inline-block;${dash}"></span>${ds.name} (${ds.pts.length})`;
          leg.appendChild(item);
        });
      }
    }
    return res;
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => toast('Full screen blocked by browser.'));
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }
  document.addEventListener('fullscreenchange', () => {
    const isFs = !!document.fullscreenElement;
    if ($('btnFullscreen')) $('btnFullscreen').classList.toggle('on', isFs);
    if ($('fsIco')) $('fsIco').innerHTML = `<use href="#${isFs ? 'i-fs-exit' : 'i-fs'}"/>`;
    setTimeout(resizeCanvas, 60);
  });

  // ---- Event Bindings ----
  function bindEvents() {
    // Header buttons
    $('btnOpen').onclick = () => $('imgInput').click();
    $('imgInput').onchange = e => {
      const f = e.target.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => loadImageSrc(r.result, f.name);
      r.readAsDataURL(f);
      e.target.value = '';
    };
    $('btnSaveProj').onclick = saveProject;
    $('btnLoadProj').onclick = () => $('projInput').click();
    $('projInput').onchange = e => { if (e.target.files[0]) loadProjectFile(e.target.files[0]); e.target.value = ''; };
    $('btnUndo').onclick = undo;
    $('btnRedo').onclick = redo;
    $('btnZoomIn').onclick = () => zoomBy(1.25);
    $('btnZoomOut').onclick = () => zoomBy(1 / 1.25);
    $('btnFit').onclick = fitImage;
    $('btnOverlay').onclick = e => { S.showOverlay = !S.showOverlay; e.target.classList.toggle('on', S.showOverlay); renderCanvas(); };
    $('btnRefGuides').onclick = e => { S.showRefGuides = !S.showRefGuides; e.target.classList.toggle('on', S.showRefGuides); renderCanvas(); };
    $('btnAxisLabels').onclick = e => { S.showAxisLabels = !S.showAxisLabels; e.target.classList.toggle('on', S.showAxisLabels); renderCanvas(); };
    $('btnSavePng').onclick = saveOverlayPng;
    $('btnTheme').onclick = () => document.body.classList.toggle('dark');
    $('btnFullscreen').onclick = toggleFullscreen;
    $('calBannerOk').onclick = () => $('cal-banner').style.display = 'none';

    // Graph Mode Dropdown
    $('typeBtn').onclick = e => {
      e.stopPropagation();
      const m = $('typeMenu');
      m.innerHTML = '';
      GRAPH_MODES.forEach(g => {
        const b = document.createElement('button');
        b.className = 'mi' + (g.id === S.mode ? ' on' : '');
        b.innerHTML = `<svg class="ico ico-sm"><use href="#${g.icon}"/></svg>${g.label}`;
        b.onclick = () => { m.style.display = 'none'; setGraphMode(g.id); };
        m.appendChild(b);
      });
      const r = $('typeBtn').getBoundingClientRect();
      m.style.left = r.left + 'px'; m.style.top = (r.bottom + 4) + 'px';
      m.style.display = 'grid';
    };
    document.addEventListener('click', () => { $('typeMenu').style.display = 'none'; $('dsMenu').style.display = 'none'; });

    // Tool Rail & Panel Tabs
    document.querySelectorAll('#rail .ibtn[data-tool]').forEach(b => b.onclick = () => setTool(b.dataset.tool));
    document.querySelectorAll('[data-tool-btn]').forEach(b => b.onclick = () => setTool(b.dataset.toolBtn));
    document.querySelectorAll('.ptab').forEach(b => b.onclick = () => setPanel(b.dataset.panel));

    // Calibration controls
    $('btnAutoDetect').onclick = () => runAutoDetectAxes(false);
    $('btnResetCal').onclick = () => { S.cal = []; S.calStep = 0; setTool('cal'); renderAll(); };
    ['optSharedOrigin', 'optParallelX', 'optParallelY', 'optUseTicks'].forEach(id => {
      $(id).onchange = () => {
        S.calOpts.sharedOrigin = $('optSharedOrigin').checked;
        S.calOpts.parallelX = $('optParallelX').checked;
        S.calOpts.parallelY = $('optParallelY').checked;
        S.calOpts.useTicks = $('optUseTicks').checked;
        if (S.cal.length) S.cal = CL.Math.applyCalibrationConstraints(S.cal, 0, S.calOpts);
        updateCalHint(); renderAll();
      };
    });
    ['valX1', 'valX2', 'valY1', 'valY2', 'scaleX', 'scaleY', 'mapLen', 'mapUnit', 'polarR', 'polarTheta', 'polarUnit', 'polarDir', 'ternTotal', 'pieTotal', 'pieDir', 'pieClose', 'ySide'].forEach(id => {
      $(id).addEventListener('input', () => { renderTable(); renderMiniChart(); if (S.panel === 'export') updateExportPreview(); });
    });

    // Auto-Trace
    $('btnPickColor').onclick = () => setTool('pick');
    $('btnScanColors').onclick = () => scanPaletteColors(false);
    $('btnTraceActive').onclick = () => traceIntoDataset(active());
    $('btnTraceAll').onclick = traceAllColors;
    $('btnDetectBars').onclick = () => {
      if (!S.imgCanvas) return toast('Open an image first.');
      pushHistory();
      const found = CL.Vision.detectBars(S.imgCanvas, {
        frame: S.frame || CL.Math.getCalBounds(S.cal),
        color: $('barColor').value,
        tolerance: Number($('barTol').value) || 65,
        orientation: S.mode,
        roi: S.roi
      });
      const res = mergePointsInto(active(), found, { minDist: 4 });
      toast(`Detected ${found.length} bar(s) — +${res.added} joined (${res.total} total)`);
      renderAll();
    };
    $('btnClearMasks').onclick = () => {
      if (S.maskCanvas) S.maskCanvas.getContext('2d').clearRect(0, 0, S.maskCanvas.width, S.maskCanvas.height);
      S.roi = null;
      toast('Masks & ROI cleared');
      renderCanvas();
    };
    $('maskBrushSize').oninput = e => { S.brushSize = +e.target.value; $('maskBrushLbl').textContent = S.brushSize + 'px'; };

    // Datasets & Lock
    $('btnAddDS').onclick = addDS;
    $('btnDupDS').onclick = () => duplicateDS(S.activeDS);
    $('btnPasteToDS').onclick = () => pastePointsInto(S.activeDS);
    $('btnClearPts').onclick = () => { pushHistory(); active().pts = []; S.selected.clear(); renderAll(); };
    $('btnDelDS').onclick = () => deleteDS(S.activeDS);
    $('lockAxis').onchange = e => { S.lockAxis = e.target.value; renderAll(); };
    $('btnSyncAllLock').onclick = syncFollowersToPrimary;

    // Data Options & Smoothing
    $('smStrength').oninput = e => {
      $('smStrengthLbl').textContent = e.target.value;
      if ($('obPenSmooth')) { $('obPenSmooth').value = e.target.value; $('obPenSmoothV').textContent = e.target.value; }
    };
    $('trSmooth').oninput = e => {
      if ($('obWandSmooth')) { $('obWandSmooth').value = e.target.value; $('obWandSmoothV').textContent = e.target.value; }
    };
    $('trCount').oninput = e => { if ($('obPts')) $('obPts').value = e.target.value; };
    $('resCount').oninput = e => { if ($('obPenPts')) $('obPenPts').value = e.target.value; };
    $('btnApplySmooth').onclick = () => applyEditOp(pts => CL.Analysis.smooth(pts, $('smMethod').value, Number($('smStrength').value)), 'Curve smoothed');
    $('btnDespike').onclick = () => applyEditOp(pts => CL.Analysis.suppressSpikes(pts, 2.2), 'Suppressed irregular spikes');
    $('btnResample').onclick = () => {
      const n = Number($('resCount').value) || 60;
      const m = $('resMode').value;
      applyEditOp(pts => m === 'uniformX' ? CL.Analysis.resampleByX(pts, n) : m === 'uniformLen' ? CL.Analysis.resampleByArcLength(pts, n) : CL.Analysis.resampleSmart(pts, n), `Resampled to ${n} points`);
    };
    $('btnSubdiv').onclick = () => applyEditOp(pts => CL.Analysis.subdivide(pts), 'Subdivided ×2');
    $('btnSimplify').onclick = () => applyEditOp(pts => CL.Analysis.simplifyRDP(pts, Number($('simpEps').value) || 1.5), 'Simplified curve');
    $('btnSnapAll').onclick = () => {
      if (!S.imgCanvas) return;
      const rad = Number($('snapRad').value) || 12;
      applyEditOp(pts => pts.map(p => constrainPoint(CL.Vision.snapPointToCurve(S.imgCanvas, p, { color: active().color, radius: rad }))), 'Snapped points to dark curve');
    };
    $('btnSortAsc').onclick = () => { pushHistory(); active().pts.sort((a, b) => a.x - b.x); renderAll(); };
    $('btnSortDesc').onclick = () => { pushHistory(); active().pts.sort((a, b) => b.x - a.x); renderAll(); };
    $('btnReverse').onclick = () => applyEditOp(pts => pts.slice().reverse(), 'Reversed point order');
    $('btnFlipH').onclick = () => applyEditOp(pts => {
      const cx = (Math.min(...pts.map(p => p.x)) + Math.max(...pts.map(p => p.x))) * 0.5;
      return pts.map(p => ({ x: 2 * cx - p.x, y: p.y }));
    }, 'Flipped horizontally');
    $('btnFlipV').onclick = () => applyEditOp(pts => {
      const cy = (Math.min(...pts.map(p => p.y)) + Math.max(...pts.map(p => p.y))) * 0.5;
      return pts.map(p => ({ x: p.x, y: 2 * cy - p.y }));
    }, 'Flipped vertically');
    $('btnFillLin').onclick = () => applyEditOp(pts => {
      const a = pts[0], b = pts[pts.length - 1], n = pts.length;
      return Array.from({ length: n }, (_, i) => ({ x: a.x + (b.x - a.x) * (i / (n - 1)), y: a.y + (b.y - a.y) * (i / (n - 1)) }));
    }, 'Filled straight gap');
    $('btnFillSpline').onclick = () => applyEditOp(pts => CL.Analysis.catmullRomSample(pts, pts.length), 'Filled smooth gap');
    $('fitType').onchange = renderMiniChart;
    $('btnFitApply').onclick = () => {
      if (!S.fitResult || S.cal.length < 4) return toast('Choose a curve fit first.');
      pushHistory();
      const cfg = getCfg();
      active().pts = active().pts.map(p => {
        const dv = CL.Math.pixelToData(p.x, p.y, S.mode, S.cal, cfg);
        const ny = S.fitResult.predict(dv.x);
        return Number.isFinite(ny) ? CL.Math.dataToPixelXY(dv.x, ny, S.cal, cfg) : p;
      });
      toast('Replaced points with fitted curve');
      renderAll();
    };
    $('btnAddExact').onclick = () => {
      if (S.cal.length < 4) return toast('Calibrate axes first.');
      const cfg = getCfg();
      const x = CL.Math.parseValue($('exactX').value, cfg.scaleX);
      const y = CL.Math.parseValue($('exactY').value, cfg.scaleY);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return toast('Enter valid numeric X and Y values.');
      pushHistory();
      addPointRespectingLock(active(), CL.Math.dataToPixelXY(x, y, S.cal, cfg));
      renderAll();
    };

    // Floating Selection Bar & Table Buttons
    $('sbCopy').onclick = $('btnTblCopy').onclick = () => copyPointsFrom(S.activeDS);
    $('sbPaste').onclick = () => pastePointsInto(S.activeDS);
    $('sbRev').onclick = () => applyEditOp(pts => pts.slice().reverse(), 'Reversed selection');
    $('sbFlipV').onclick = () => $('btnFlipV').click();
    $('sbSmooth').onclick = () => $('btnApplySmooth').click();
    $('sbDel').onclick = $('btnTblDel').onclick = deleteSelectedPts;

    // Image Lab
    $('btnRotL').onclick = () => transformImg(s => { const c = document.createElement('canvas'); c.width = s.height; c.height = s.width; const g = c.getContext('2d'); g.translate(0, c.height); g.rotate(-Math.PI / 2); g.drawImage(s, 0, 0); return c; }, 'Rotated -90°');
    $('btnRotR').onclick = () => transformImg(s => { const c = document.createElement('canvas'); c.width = s.height; c.height = s.width; const g = c.getContext('2d'); g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(s, 0, 0); return c; }, 'Rotated +90°');
    $('btnImgFlipH').onclick = () => transformImg(s => { const c = document.createElement('canvas'); c.width = s.width; c.height = s.height; const g = c.getContext('2d'); g.translate(c.width, 0); g.scale(-1, 1); g.drawImage(s, 0, 0); return c; }, 'Flipped H');
    $('btnImgFlipV').onclick = () => transformImg(s => { const c = document.createElement('canvas'); c.width = s.width; c.height = s.height; const g = c.getContext('2d'); g.translate(0, c.height); g.scale(1, -1); g.drawImage(s, 0, 0); return c; }, 'Flipped V');
    $('btnScaleUp').onclick = () => transformImg(s => { const c = document.createElement('canvas'); c.width = s.width * 2; c.height = s.height * 2; c.getContext('2d').drawImage(s, 0, 0, c.width, c.height); return c; }, 'Scaled ×2');
    $('btnScaleDn').onclick = () => transformImg(s => { const c = document.createElement('canvas'); c.width = Math.max(50, Math.round(s.width / 2)); c.height = Math.max(50, Math.round(s.height / 2)); c.getContext('2d').drawImage(s, 0, 0, c.width, c.height); return c; }, 'Scaled ×0.5');
    $('deskewAng').oninput = e => $('deskewLbl').textContent = e.target.value + '°';
    $('btnApplyDeskew').onclick = () => {
      const ang = Number($('deskewAng').value) * Math.PI / 180;
      if (Math.abs(ang) < 0.001) return;
      transformImg(s => {
        const c = document.createElement('canvas');
        c.width = s.width; c.height = s.height;
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.translate(c.width / 2, c.height / 2); g.rotate(ang); g.drawImage(s, -s.width / 2, -s.height / 2);
        return c;
      }, 'Deskewed image');
      $('deskewAng').value = 0; $('deskewLbl').textContent = '0°';
    };
    $('btnApplyCrop').onclick = applyCrop;
    $('btnFiltGrid').onclick = () => applyPixelFilter('grid');
    $('btnFiltContrast').onclick = () => applyPixelFilter('contrast');
    $('btnFiltGray').onclick = () => applyPixelFilter('gray');
    $('btnFiltInvert').onclick = () => applyPixelFilter('invert');
    $('btnFiltThr').onclick = () => applyPixelFilter('thr');
    $('imgThr').oninput = e => $('imgThrLbl').textContent = e.target.value;
    $('imgOpacity').oninput = e => { S.imgOpacity = +e.target.value; $('imgOpLbl').textContent = Math.round(S.imgOpacity * 100) + '%'; renderCanvas(); };
    $('loupeMag').oninput = e => $('loupeMagLbl').textContent = e.target.value + '×';
    $('btnResetImg').onclick = () => { if (S.origCanvas) { setWorkingImage(cloneCanvas(S.origCanvas), true); toast('Reset to original image'); } };

    // Export (listen to both input & change for select dropdowns across all browsers)
    ['expFmt', 'expSep', 'expSort', 'expNF', 'expND'].forEach(id => {
      $(id).addEventListener('input', () => { updateExportPreview(); renderTable(); });
      $(id).addEventListener('change', () => { updateExportPreview(); renderTable(); });
    });
    // Combined Plot & Shortcuts Modals (blur background while open)
    $('btnAllPlot').onclick = openAllPlotDialog;
    if ($('expPlotBox')) $('expPlotBox').onclick = openAllPlotDialog;
    $('btnCloseAllPlot').onclick = () => closeModal($('allPlotDlg'));
    $('allPlotDlg').addEventListener('close', syncModalBlur);
    $('allPlotDlg').addEventListener('click', e => { if (e.target === $('allPlotDlg')) closeModal($('allPlotDlg')); });

    $('btnShortcuts').onclick = openShortcutsModal;
    $('btnCloseShortcuts').onclick = () => closeModal($('shortcutsDlg'));
    $('shortcutsDlg').addEventListener('close', syncModalBlur);
    $('shortcutsDlg').addEventListener('click', e => { if (e.target === $('shortcutsDlg')) closeModal($('shortcutsDlg')); });
    $('scSearch').addEventListener('input', renderShortcutsModal);
    document.querySelectorAll('#scCats .sc-cat').forEach(btn => {
      btn.onclick = () => {
        scActiveCat = btn.dataset.cat;
        document.querySelectorAll('#scCats .sc-cat').forEach(b => b.classList.toggle('on', b === btn));
        renderShortcutsModal();
      };
    });

    // Dock toggles
    $('btnToggleData').onclick = toggleDataDock;
    $('btnToggleInsp').onclick = toggleInspDock;
    $('btnSaveAllPlotPng').onclick = () => {
      $('allPlotCanvas').toBlob(blob => CL.Export.downloadBlob(blob, `${S.imgName}-combined-plot.png`, 'image/png'));
      toast('Saved combined plot PNG!');
    };
    $('btnDownload').onclick = () => {
      const res = updateExportPreview();
      if (!res.text) return toast('No points to export yet.');
      CL.Export.downloadBlob(res.text, `${S.imgName}-data.${res.ext}`, res.mime);
      toast(`Downloaded ${S.imgName}-data.${res.ext}`);
    };
    $('btnCopyExp').onclick = async () => {
      const res = updateExportPreview();
      if (!res.text) return toast('No points to copy.');
      try { await navigator.clipboard.writeText(res.text); toast('Export copied to clipboard!'); }
      catch { toast('Clipboard permission denied.'); }
    };
  }

  // ---- Boot ----
  bindEvents();
  setGraphMode('xy');
  setTool('select');
  setPanel('axes');
  resizeCanvas();
  renderAll();
})(window.TraceLab = window.TraceLab || {});
