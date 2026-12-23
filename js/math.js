/* TraceLab — Math parser, scale transforms, coordinate calibration & geometry */
(function (CL) {
  'use strict';

  const MathEngine = {};

  /**
   * Safe recursive-descent math expression evaluator.
   * Supports +, -, *, /, ^, parentheses, pi, e, and common scientific functions.
   */
  MathEngine.evalExpr = function (raw) {
    if (typeof raw === 'number') return raw;
    const str = String(raw || '').trim();
    if (!str) return NaN;

    // Date / time strings (ISO or YYYY/MM/DD etc.) handled separately by parseValue
    const tokens = tokenize(str);
    if (!tokens || !tokens.length) return NaN;

    let pos = 0;
    const peek = () => tokens[pos];
    const eat = () => tokens[pos++];

    function parseExpression() {
      let left = parseTerm();
      while (peek() && (peek().t === '+' || peek().t === '-')) {
        const op = eat().t;
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      let left = parsePower();
      while (peek() && (peek().t === '*' || peek().t === '/')) {
        const op = eat().t;
        const right = parsePower();
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }

    function parsePower() {
      const base = parseUnary();
      if (peek() && peek().t === '^') {
        eat();
        const exp = parsePower();
        return Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().t === '-') { eat(); return -parseUnary(); }
      if (peek() && peek().t === '+') { eat(); return parseUnary(); }
      return parsePrimary();
    }

    function parsePrimary() {
      const tok = peek();
      if (!tok) return NaN;
      if (tok.t === 'num') { eat(); return tok.v; }
      if (tok.t === '(') {
        eat();
        const val = parseExpression();
        if (peek() && peek().t === ')') eat();
        return val;
      }
      if (tok.t === 'id') {
        eat();
        const name = tok.v.toLowerCase();
        if (name === 'pi') return Math.PI;
        if (name === 'e') return Math.E;
        if (name === 'tau') return Math.PI * 2;
        if (peek() && peek().t === '(') {
          eat();
          const args = [];
          if (!peek() || peek().t !== ')') {
            args.push(parseExpression());
            while (peek() && peek().t === ',') { eat(); args.push(parseExpression()); }
          }
          if (peek() && peek().t === ')') eat();
          const a = args[0], b = args[1];
          switch (name) {
            case 'sin': return Math.sin(a);
            case 'cos': return Math.cos(a);
            case 'tan': return Math.tan(a);
            case 'asin': return Math.asin(a);
            case 'acos': return Math.acos(a);
            case 'atan': return Math.atan(a);
            case 'atan2': return Math.atan2(a, b);
            case 'sinh': return Math.sinh(a);
            case 'cosh': return Math.cosh(a);
            case 'tanh': return Math.tanh(a);
            case 'sqrt': return Math.sqrt(a);
            case 'cbrt': return Math.cbrt(a);
            case 'abs': return Math.abs(a);
            case 'ln': case 'log': return Math.log(a);
            case 'log10': return Math.log10(a);
            case 'log2': return Math.log2(a);
            case 'exp': return Math.exp(a);
            case 'pow': return Math.pow(a, b);
            case 'floor': return Math.floor(a);
            case 'ceil': return Math.ceil(a);
            case 'round': return Math.round(a);
            case 'deg': return a * 180 / Math.PI;
            case 'rad': return a * Math.PI / 180;
            default: return NaN;
          }
        }
        return NaN;
      }
      return NaN;
    }

    const result = parseExpression();
    return pos === tokens.length ? result : NaN;
  };

  function tokenize(s) {
    const out = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (ch === '−' || ch === '–') { out.push({ t: '-' }); i++; continue; }
      if (ch === '×' || ch === '·') { out.push({ t: '*' }); i++; continue; }
      if (ch === '÷') { out.push({ t: '/' }); i++; continue; }
      if (ch === 'π') { out.push({ t: 'id', v: 'pi' }); i++; continue; }
      if ('+-*/^(),'.includes(ch)) { out.push({ t: ch }); i++; continue; }
      if (/[0-9.]/.test(ch)) {
        let j = i;
        while (j < s.length && /[0-9.]/.test(s[j])) j++;
        if (j < s.length && (s[j] === 'e' || s[j] === 'E')) {
          let k = j + 1;
          if (k < s.length && (s[k] === '+' || s[k] === '-')) k++;
          if (k < s.length && /[0-9]/.test(s[k])) {
            while (k < s.length && /[0-9]/.test(s[k])) k++;
            j = k;
          }
        }
        const v = Number(s.slice(i, j));
        if (!Number.isFinite(v)) return null;
        out.push({ t: 'num', v });
        i = j;
        continue;
      }
      if (/[a-zA-Z_]/.test(ch)) {
        let j = i;
        while (j < s.length && /[a-zA-Z0-9_]/.test(s[j])) j++;
        out.push({ t: 'id', v: s.slice(i, j) });
        i = j;
        continue;
      }
      return null;
    }
    return out;
  }

  /**
   * Parse coordinate value depending on scale type (supports dates, lat/lon DMS, math).
   */
  MathEngine.parseValue = function (raw, scale) {
    const s = String(raw || '').trim();
    if (!s) return NaN;
    if (scale === 'date') {
      const ts = Date.parse(s);
      if (Number.isFinite(ts)) return ts;
      return MathEngine.evalExpr(s);
    }
    if (scale === 'lat' || scale === 'lon') {
      // Check DMS format e.g. 37°46'30"N
      const m = s.match(/^(-?\d+(?:\.\d+)?)\s*[°d]\s*(?:(\d+(?:\.\d+)?)\s*['m]\s*)?(?:(\d+(?:\.\d+)?)\s*["s]?\s*)?([NSEWnsew])?$/);
      if (m) {
        let deg = parseFloat(m[1]);
        const sign = deg < 0 ? -1 : 1;
        deg = Math.abs(deg) + (parseFloat(m[2] || 0) / 60) + (parseFloat(m[3] || 0) / 3600);
        if (m[4]) {
          const dir = m[4].toUpperCase();
          deg = (dir === 'S' || dir === 'W') ? -deg : deg;
        } else {
          deg *= sign;
        }
        return deg;
      }
    }
    return MathEngine.evalExpr(s);
  };

  MathEngine.toScaled = function (v, scale) {
    if (!Number.isFinite(v)) return NaN;
    if (scale === 'log10') return v > 0 ? Math.log10(v) : NaN;
    if (scale === 'ln') return v > 0 ? Math.log(v) : NaN;
    if (scale === 'recip') return v !== 0 ? 1 / v : NaN;
    return v;
  };

  MathEngine.fromScaled = function (s, scale) {
    if (!Number.isFinite(s)) return NaN;
    if (scale === 'log10') return Math.pow(10, s);
    if (scale === 'ln') return Math.exp(s);
    if (scale === 'recip') return s !== 0 ? 1 / s : NaN;
    return s;
  };

  MathEngine.formatValue = function (v, scale, mode, digits) {
    if (!Number.isFinite(v)) return '—';
    if (scale === 'date') {
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? '—' : d.toISOString().slice(0, 19).replace('T', ' ');
    }
    if (mode === 'exact') {
      if (Object.is(v, -0) || v === 0) return '0';
      return Number(v.toPrecision(12)).toString();
    }
    const parsed = parseInt(digits, 10);
    const n = Number.isNaN(parsed) ? 5 : Math.max(0, Math.min(15, parsed));
    if (mode === 'dec') return v.toFixed(n);
    if (mode === 'sig') return Number(v).toPrecision(Math.max(1, n));
    if (mode === 'exp') return v.toExponential(n);
    // Automatic compact formatting that preserves significant precision on small numbers
    const av = Math.abs(v);
    if (av === 0) return '0';
    if (av < 1e-4 || av >= 1e7) return v.toExponential(Math.max(1, n));
    if (av < 1) return Number(v.toPrecision(Math.max(1, n))).toString();
    return Number(v.toFixed(n)).toString();
  };

  /**
   * General affine 2D XY calibration supporting non-orthogonal (rotated/skewed) axes
   * as well as orthogonal parallel axes and shared origin.
   */
  MathEngine.pixelToDataXY = function (px, py, cal, cfg) {
    if (!cal || cal.length < 4) return { x: px, y: py };
    const [pX1, pX2, pY1, pY2] = cal;
    const vxX = pX2.x - pX1.x, vxY = pX2.y - pX1.y;
    const vyX = pY2.x - pY1.x, vyY = pY2.y - pY1.y;
    const det = vxX * vyY - vxY * vyX;
    if (Math.abs(det) < 1e-9) return { x: NaN, y: NaN };

    const sx1 = MathEngine.toScaled(MathEngine.parseValue(cfg.x1, cfg.scaleX), cfg.scaleX);
    const sx2 = MathEngine.toScaled(MathEngine.parseValue(cfg.x2, cfg.scaleX), cfg.scaleX);
    const sy1 = MathEngine.toScaled(MathEngine.parseValue(cfg.y1, cfg.scaleY), cfg.scaleY);
    const sy2 = MathEngine.toScaled(MathEngine.parseValue(cfg.y2, cfg.scaleY), cfg.scaleY);

    // Project (px, py) onto basis (vx, vy) relative to pX1 and pY1 independently
    const d1x = px - pX1.x, d1y = py - pX1.y;
    const d2x = px - pY1.x, d2y = py - pY1.y;
    const tx = (d1x * vyY - d1y * vyX) / det;
    const ty = (vxX * d2y - vxY * d2x) / det;

    const x = MathEngine.fromScaled(sx1 + tx * (sx2 - sx1), cfg.scaleX);
    const y = MathEngine.fromScaled(sy1 + ty * (sy2 - sy1), cfg.scaleY);
    return { x, y };
  };

  MathEngine.dataToPixelXY = function (dx, dy, cal, cfg) {
    if (!cal || cal.length < 4) return { x: dx, y: dy };
    const [pX1, pX2, pY1, pY2] = cal;
    const sx1 = MathEngine.toScaled(MathEngine.parseValue(cfg.x1, cfg.scaleX), cfg.scaleX);
    const sx2 = MathEngine.toScaled(MathEngine.parseValue(cfg.x2, cfg.scaleX), cfg.scaleX);
    const sy1 = MathEngine.toScaled(MathEngine.parseValue(cfg.y1, cfg.scaleY), cfg.scaleY);
    const sy2 = MathEngine.toScaled(MathEngine.parseValue(cfg.y2, cfg.scaleY), cfg.scaleY);
    const tx = (MathEngine.toScaled(dx, cfg.scaleX) - sx1) / (sx2 - sx1 || 1);
    const ty = (MathEngine.toScaled(dy, cfg.scaleY) - sy1) / (sy2 - sy1 || 1);

    const vxX = pX2.x - pX1.x, vxY = pX2.y - pX1.y;
    const vyX = pY2.x - pY1.x, vyY = pY2.y - pY1.y;
    const det = vxX * vyY - vxY * vyX;
    if (Math.abs(det) < 1e-9) return { x: pX1.x, y: pX1.y };

    // Solve line intersection:
    // (P - pX1) x vy = tx * det
    // vx x (P - pY1) = ty * det
    const c1 = tx * det + (pX1.x * vyY - pX1.y * vyX);
    const c2 = ty * det + (vxX * pY1.y - vxY * pY1.x);
    const px = (vxX * c1 + vyX * c2) / det;
    const py = (vxY * c1 + vyY * c2) / det;
    return { x: px, y: py };
  };

  /**
   * Pixel conversion dispatcher for all graph modes supported by TraceLab.
   */
  MathEngine.pixelToData = function (px, py, mode, cal, cfg) {
    if (mode === 'xy') return MathEngine.pixelToDataXY(px, py, cal, cfg);

    if (mode === 'barv') {
      if (!cal || cal.length < 2) return { x: px, y: py };
      const [p1, p2] = cal;
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = ((px - p1.x) * dx + (py - p1.y) * dy) / len2;
      const sy1 = MathEngine.toScaled(MathEngine.parseValue(cfg.y1, cfg.scaleY), cfg.scaleY);
      const sy2 = MathEngine.toScaled(MathEngine.parseValue(cfg.y2, cfg.scaleY), cfg.scaleY);
      return { x: px, y: MathEngine.fromScaled(sy1 + t * (sy2 - sy1), cfg.scaleY) };
    }

    if (mode === 'barh') {
      if (!cal || cal.length < 2) return { x: px, y: py };
      const [p1, p2] = cal;
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = ((px - p1.x) * dx + (py - p1.y) * dy) / len2;
      const sx1 = MathEngine.toScaled(MathEngine.parseValue(cfg.x1, cfg.scaleX), cfg.scaleX);
      const sx2 = MathEngine.toScaled(MathEngine.parseValue(cfg.x2, cfg.scaleX), cfg.scaleX);
      return { x: MathEngine.fromScaled(sx1 + t * (sx2 - sx1), cfg.scaleX), y: py };
    }

    if (mode === 'polar') {
      if (!cal || cal.length < 2) return { x: 0, y: 0 };
      const [c, ref] = cal;
      const refDist = Math.hypot(ref.x - c.x, ref.y - c.y) || 1;
      const refAng = Math.atan2(-(ref.y - c.y), ref.x - c.x);
      const rVal = MathEngine.parseValue(cfg.polarR, 'linear') || 1;
      const th0 = MathEngine.parseValue(cfg.polarTheta, 'linear') || 0;
      const r = (Math.hypot(px - c.x, py - c.y) / refDist) * rVal;
      let dAng = Math.atan2(-(py - c.y), px - c.x) - refAng;
      if (cfg.polarDir === 'cw') dAng = -dAng;
      while (dAng < 0) dAng += Math.PI * 2;
      dAng = dAng % (Math.PI * 2);
      const th = cfg.polarUnit === 'deg' ? th0 + dAng * 180 / Math.PI : th0 + dAng;
      return { x: r, y: th };
    }

    if (mode === 'tern') {
      if (!cal || cal.length < 3) return { x: 0, y: 0, z: 0 };
      const [A, B, C] = cal;
      const denom = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y) || 1;
      const tot = MathEngine.parseValue(cfg.ternTotal, 'linear') || 100;
      const la = ((B.y - C.y) * (px - C.x) + (C.x - B.x) * (py - C.y)) / denom;
      const lb = ((C.y - A.y) * (px - C.x) + (A.x - C.x) * (py - C.y)) / denom;
      const lc = 1 - la - lb;
      return { x: la * tot, y: lb * tot, z: lc * tot };
    }

    if (mode === 'map' || mode === 'dist' || mode === 'area') {
      if (!cal || cal.length < 2) return { x: px, y: py };
      const [p1, p2] = cal;
      const pxLen = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
      const realLen = MathEngine.parseValue(cfg.mapLen, 'linear') || 100;
      const unit = realLen / pxLen;
      return { x: (px - p1.x) * unit, y: (p1.y - py) * unit };
    }

    return { x: px, y: py };
  };

  MathEngine.mapScaleFactor = function (cal, cfg) {
    if (!cal || cal.length < 2) return 1;
    const pxLen = Math.hypot(cal[1].x - cal[0].x, cal[1].y - cal[0].y) || 1;
    const realLen = MathEngine.parseValue(cfg.mapLen, 'linear') || 1;
    return realLen / pxLen;
  };

  MathEngine.distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

  MathEngine.pointToSegmentDist = function (p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return { d: Math.hypot(p.x - a.x, p.y - a.y), t: 0, x: a.x, y: a.y };
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    const projX = a.x + t * dx, projY = a.y + t * dy;
    return { d: Math.hypot(p.x - projX, p.y - projY), t, x: projX, y: projY };
  };

  MathEngine.polygonArea = function (pts) {
    if (!pts || pts.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  };

  MathEngine.pointInPolygon = function (p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y;
      const xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > p.y) !== (yj > p.y)) &&
        (p.x < (xj - xi) * (p.y - yi) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  MathEngine.angleDeg = function (a, vertex, c) {
    const v1x = a.x - vertex.x, v1y = a.y - vertex.y;
    const v2x = c.x - vertex.x, v2y = c.y - vertex.y;
    const d1 = Math.hypot(v1x, v1y), d2 = Math.hypot(v2x, v2y);
    if (d1 < 1e-9 || d2 < 1e-9) return 0;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (d1 * d2)));
    return Math.acos(cos) * 180 / Math.PI;
  };

  MathEngine.pieAngles = function (center, pts, dir, closeLast, totalVal) {
    if (!center || !pts || pts.length < 2) return [];
    const angs = pts.map(p => Math.atan2(p.y - center.y, p.x - center.x));
    const slices = [];
    const count = closeLast ? pts.length : pts.length - 1;
    for (let i = 0; i < count; i++) {
      const a1 = angs[i], a2 = angs[(i + 1) % pts.length];
      let d = dir === 'cw' ? (a2 - a1) : (a1 - a2);
      while (d <= 0) d += Math.PI * 2;
      if (d > Math.PI * 2) d %= Math.PI * 2;
      const pct = (d / (Math.PI * 2)) * 100;
      const val = Number.isFinite(totalVal) && totalVal > 0 ? (pct / 100) * totalVal : pct;
      slices.push({ index: i + 1, angleDeg: d * 180 / Math.PI, percent: pct, value: val, a1, a2 });
    }
    return slices;
  };

  /**
   * Constrain calibration handles according to user options:
   * - sharedOrigin: X1 and Y1 stay locked together
   * - parallelX: X2 follows X1's Y coordinate (horizontal)
   * - parallelY: Y2 follows Y1's X coordinate (vertical)
   */
  MathEngine.applyCalibrationConstraints = function (cal, changedIdx, opts) {
    if (!cal || !cal.length) return cal;
    const c = cal.map(p => ({ x: p.x, y: p.y }));
    if (opts.sharedOrigin && c[0] && c[2]) {
      if (changedIdx === 0) { c[2].x = c[0].x; c[2].y = c[0].y; }
      else if (changedIdx === 2) { c[0].x = c[2].x; c[0].y = c[2].y; }
      else { c[2].x = c[0].x; c[2].y = c[0].y; }
    }
    if (opts.parallelX && c[0] && c[1]) {
      if (changedIdx === 1) c[1].y = c[0].y;
      else c[1].y = c[0].y;
    }
    if (opts.parallelY && c[2] && c[3]) {
      if (changedIdx === 3) c[3].x = c[2].x;
      else c[3].x = c[2].x;
    }
    return c;
  };

  MathEngine.getCalBounds = function (cal) {
    if (!cal || cal.length < 4) return null;
    const xs = cal.map(p => p.x), ys = cal.map(p => p.y);
    return {
      left: Math.min(...xs),
      right: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys)
    };
  };

  CL.Math = MathEngine;
})(window.TraceLab = window.TraceLab || {});
