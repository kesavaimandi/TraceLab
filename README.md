<p align="center">
  <img src="assets/tracelab-icon.png" width="84" alt="TraceLab logo">
</p>

<h1 align="center">TraceLab</h1>

<p align="center">
  A local, browser-based plot digitizer for extracting accurate numerical data from scientific figures, papers, and lab charts.
</p>

---

TraceLab turns static graph images (`PNG`, `JPG`, `WEBP`, `GIF`, `BMP`, `SVG`) into clean, calibrated datasets ready for Excel, Python, MATLAB, or LaTeX. It runs entirely offline in your browser with no build step, no server, and no external dependencies — just open `index.html`.

Everything happens client-side: images never leave your machine.

## Why It Exists

Most online digitizers get clunky fast on real engineering plots — dotted grids, overlapping force-displacement curves, steep brittle drops, legends sitting inside the plot frame, or multi-series graphs that need to share identical X coordinates. TraceLab was built around those actual lab workflows:

- **Auto-detect axes on open** for boxed plots, open L-shaped axes, and dual-Y colored plots.
- **Shared X/Y axis locking** so multiple curves follow one primary dataset with faint `20%` opacity reference guides across the plot.
- **Continuity-constrained auto-tracing** that favors dark foreground pixels, skips legend boxes and grid lines, tracks overlapping stretches, and stays smooth without random jumps.
- **Non-destructive editing** — Pen Curve Fill, Magic Trace Wand, Trace Active Line, and Detect Bars join new points onto your existing dataset by default instead of wiping previous work.
- **Single combined plot preview** directly in the workspace and Export tab, with full-precision output free of IEEE-754 trailing float noise.

---

## Quick Start

1. Download or clone the repository.
2. Double-click `index.html` in any modern Chromium, Firefox, or Safari browser.
3. Drop an image onto the canvas, click **Open**, or paste a screenshot with `Ctrl+V`.

No `npm install`, no Python backend, and no internet connection required.

---

## Typical Lab Workflow

1. **Load an image** — drag & drop, open from disk (`Ctrl+O`), or paste from clipboard (`Ctrl+V`). Axes are auto-detected right away.
2. **Verify calibration (`1` / Calibrate)** — check the `X1`, `X2`, `Y1`, `Y2` markers (drag any handle if needed) and type the axis values. Math expressions like `pi/2`, `1/4`, `sqrt(2)`, `1e-3`, or `2^10` work directly in the value fields.
3. **Trace or digitize (`2` / Trace, or bottom tool dock)**
   - **Fastest:** click **Detect Colors** and **Trace All**, or pick a single curve color with `I` / palette chip and click **Trace Active Line**.
   - **Targeted:** select **Magic Trace Wand (`W`)** and click directly on a curve to seed-trace it end-to-end.
   - **Low-resolution or noisy plots:** use **Pen Curve Fill (`P`)** to click sparse corners and fill smooth points in between.
4. **Lock multi-series axes (`3` / Series)** — mark one curve as **Primary** to project `20%` vertical (or horizontal) guide lines. Every other linked series automatically obeys those exact X (or Y) values across manual adding, dragging, redrawing, pen fill, and auto-tracing.
5. **Refine data (`4` / Polish)** — smooth (`Savitzky-Golay`, `Gaussian`, `Moving Average`, `Catmull-Rom`), de-spike, simplify (RDP), resample, snap to curve, fill gaps, or fit a curve (`Linear`, `Poly 2–4`, `Exponential`, `Power`) with live `R²` readout.
6. **Export (`6` / Export)** — inspect the combined plot preview, pick a format and precision (`Exact`, `Auto`, `Fixed Decimals`, `Significant Digits`, `Exponential`), then download or copy.

---

## Supported Graph Modes

Switch modes anytime from the **Graph Mode** menu next to the brand mark:

| Mode | Purpose |
| :--- | :--- |
| **2D XY Plot** | Standard Cartesian plots with Linear, Log10, Natural Log (`ln`), Reciprocal (`1/x`), Date/Time, and Lat/Lon scales, plus dual-Y color matching. |
| **Vertical Bar** | Column charts and histograms calibrated from two Y-axis points, with automatic color-based bar detection. |
| **Horizontal Bar** | Horizontal bar charts calibrated from two X-axis points, with automatic bar-end detection. |
| **Pie / Doughnut** | Click the center once, then slice boundaries; reports angle, percentage, and optional scaled value right on the chart and table. |
| **Polar Plot** | Center + reference point calibration supporting degrees/radians and CW/CCW direction with a live reference ring. |
| **Ternary Diagram** | Three-corner calibration (`A`, `B`, `C`) with customizable component labels and total sum. |
| **Map Scale** | Calibrate a known scale bar to read real-world `(X, Y)` distances and coordinates. |
| **Distance** | Measure polyline segment lengths and total path distance using a scale bar, with on-canvas segment labels. |
| **Angle** | Click 3 points per angle (`Arm A → Vertex → Arm B`). Draws independent angle arcs with degree readouts and exports `Angle_ID, Degrees`. |
| **Polygon Area** | Outline any irregular shape to compute scaled area with a live label inside the polygon. |

---

## Editing Tools (Bottom Tool Dock)

Every tool displays its live options in the floating capsule right above the dock:

| Key | Tool | What It Does |
| :---: | :--- | :--- |
| `V` | **Select & Move** | Box-select points (`Shift` adds), drag the whole group together, drag calibration markers, nudge with arrow keys. |
| `L` | **Lasso Select** | Freehand loop selection for irregular clusters of points. |
| `H` | **Hand / Pan** | Pan around zoomed plots. You can also hold `Space` or middle-drag from any tool. |
| `X` | **Calibrate Axes** | Click reference handles manually (`3` clicks when `X1=Y1` shared origin is on, `4` when off). |
| `A` | **Add Points** | Click to place points; obeys Fixed X/Y lock and optional live snap-to-curve. |
| `E` | **Edit Node & Line** | Drag individual points, click any segment to insert a node, `Alt+click` to delete. |
| `P` | **Pen Curve Fill** | Click sparse corners along a curve to fill smooth intermediate points. Set point count, smoothness, and **Join existing** right in the bar. Press `Enter` to commit, `Backspace` to undo the last anchor. |
| `W` | **Magic Trace Wand** | Click directly on any line to sample its color and trace smoothly end-to-end. Adjustable tolerance, point count, smoothness, dark-only, overlap following, and **Join existing**. |
| `B` | **Redraw Stretch** | Freehand draw over a stretch of curve to replace just that region, with spacing, smoothing, and optional dark-curve snap. |
| `S` | **Smooth Brush** | Paint locally over jagged points to iron them out (adjustable size, strength, passes, lock endpoints). |
| `M` | **Magnet Snap Brush** | Brush near points to pull them onto the darkest nearby matching curve pixels (adjustable pull radius, strength, tolerance). |
| `D` | **Eraser** | Sweep-erase points with a brush or switch to single-point deletion. |
| `I` | **Eyedropper** | Sample the exact curve color (`1×1 px`, `3×3 dark`, or `5×5 dark`) straight into the active dataset and tracer. |
| `K` | **Mask Brush** | Paint or erase translucent exclusion masks over legends, annotations, or noise so auto-trace skips them. |
| `R` | **Trace Region (ROI)** | Draw a bounding rectangle to constrain auto-tracing inside a specific area of the plot. |
| `C` | **Crop Image** | Drag a crop rectangle and apply it directly from the bar or Image Lab panel. |

---

## Workspace Panels

Switch panels via the centered header bar or number keys `1`–`6`:

1. **Calibrate (`1`)** — Auto Detect Axes, shared origin (`X1 = Y1`), parallel X/Y constraints, tick-mark snapping, math-enabled reference values, axis scales, and dual-Y side selection.
2. **Trace (`2`)** — Dataset name & target color, line style filter (`Any`, `Solid only`, `Dashed / Dotted`), dominant color scanner, tolerance, point count, smoothness, gap bridging, dark-pixel filtering, overlap following, auto-legend & auto-grid suppression, steep vertical drops, and bar detection.
3. **Series (`3`)** — Multi-dataset management: inline rename, color picker, visibility toggle, line style toggle, duplicate, copy/paste points between datasets, merge/reorder, export include/exclude, Primary X/Y reference ribbon, and **Sync Followers to Primary**.
4. **Polish (`4`)** — Smoothing (`Savitzky-Golay`, `Gaussian`, `Moving Average`, `Catmull-Rom`), De-Spike, Resample (`Smart peaks`, `Uniform X`, `Arc Length`), Subdivide ×2, Simplify (RDP), Snap to Curve, Flip H/V, Reverse, Fill Gap, Curve Fitting with `R²`, and exact `(X, Y)` coordinate entry.
5. **Image (`5`)** — Rotate ±90°, arbitrary deskew angle, Flip H/V, Scale ×2 / ×0.5, Crop, Remove Grid, Contrast Enhance, Grayscale, Invert, B&W Threshold, image opacity, and magnifier loupe settings.
6. **Export (`6`)** — Combined visual **Plot Preview** (click to expand and save as PNG), format selector, sorting (`As digitized`, `X ascending`, `X descending`, `Nearest neighbor`), number format (`Exact`, `Auto`, `Fixed Decimals`, `Significant Digits`, `Exponential`), download, and clipboard copy.

---

## Keyboard Shortcuts

Press **`?`** or **`Ctrl+/`** (or click **Shortcuts** in the header) to open the searchable shortcut overlay at any time. Highlights:

| Category | Shortcuts |
| :--- | :--- |
| **Panels** | `1`–`6` switch panels · `Tab` / `Shift+Tab` cycle series · `Alt+1–9` jump to series |
| **Files & History** | `Ctrl+O` Open · `Ctrl+S` Save Project · `Ctrl+Shift+S` Save PNG · `Ctrl+E` Download Export · `Ctrl+Shift+E` Combined Plot · `Ctrl+Z` / `Ctrl+Y` Undo / Redo |
| **Auto-Trace & Axes** | `F1` / `Alt+D` Auto Detect Axes · `Alt+T` Trace Active · `Ctrl+Alt+T` Trace All · `Alt+X` cycle Fixed X/Y/Off · `Alt+S` sync followers |
| **Series & Selection** | `Alt+N` New Dataset · `Alt+Shift+D` Duplicate · `Ctrl+A` / `Ctrl+Shift+A` / `Ctrl+I` Select / Deselect / Invert · `Ctrl+C` / `Ctrl+V` Copy / Paste points · `Del` Delete |
| **Polish** | `Ctrl+Shift+M` Smooth · `Ctrl+Shift+K` De-Spike · `Alt+R` Reverse · `Alt+V` / `Alt+H` Flip V / H |
| **Live Values** | `[` / `]` Brush Size · `Shift+[` / `Shift+]` Smoothness · `Alt+[` / `Alt+]` Tolerance · `,` / `.` Target Points (`±5`, `Shift` = `±20`) · `Arrows` Nudge (`1px`, `Shift` = `10px`) |
| **View** | `+` / `-` / `0` Zoom / Fit · `O` Overlay · `G` 20% Guides · `N` Axis Labels · `T` Light/Dark Theme · `F` Full Screen · `Ctrl+[` / `Ctrl+]` Toggle Docks · `\` Focus Canvas |

*(Shortcuts automatically pause while typing inside text inputs, and avoid browser-reserved combos like `Ctrl+Shift+N` / `Ctrl+Shift+T` / `Ctrl+Shift+D`.)*

---

## Export Formats

- **Spreadsheets & tables:** `CSV`, `TSV`, `Custom separator`, **Shared-X Matrix** (`.csv`, aligned across all series with interpolation where needed), and **Microsoft Excel** (`.xls` SpreadsheetML with an `All_Series` combined sheet plus individual sheets per dataset, unique safe sheet names, and proper formatted dates).
- **Code & documents:** `JSON`, `Python / NumPy` (`.py`), `MATLAB` (`.m`), `HTML table` (`.html`), and `LaTeX tabular` (`.tex`).
- **Visual & project:** Annotated **PNG** (original image with traced curves and optional 20% guides), **Combined Plot PNG** (publication-style chart from `Plot All`), and **`.tracelab.json`** project files (full round-trip of image, calibration, datasets, masks, and settings; older `.curvelab.json` files are still accepted).

---

## Project Structure

```text
.
├── index.html              # Layout, SVG icon sprite, modals, script loader
├── css/
│   └── style.css           # Minimalist monochrome light/dark theme & floating docks
├── js/
│   ├── math.js             # Expression parser, axis scales, coordinate transforms
│   ├── analysis.js         # Smoothing, de-spiking, RDP, resampling, curve fitting, stats
│   ├── vision.js           # Axis/tick detection, legend & grid masking, auto-tracer, bar detector
│   ├── export.js           # Multi-format export builders (CSV, Excel, JSON, Python, MATLAB, etc.)
│   └── app.js              # State, canvas renderer, tool handlers, shortcuts, UI bindings
├── assets/
│   ├── tracelab-icon.png   # Application icon
│   └── favicon.png         # Browser tab favicon
└── image test/             # Sample scientific plots (boxed, open L, dual-Y, dashed, crossings)
```

---

## Tips for Tricky Plots

- **Same-color solid vs. dashed curves:** pick the curve color, set **Style** to `Solid only` or `Dashed / Dotted` in the Trace panel, or click each branch with **Magic Trace Wand (`W`)** and uncheck **Join existing** when switching to a separate curve.
- **Overlapping initial slopes:** keep **Follow overlapping hidden segments** checked so each curve continues smoothly along the shared line before diverging.
- **Dual-axis bar + line plots:** auto-trace the line curve in **2D XY Plot** mode, or switch to **Vertical Bar** mode and use **Detect Bars** for filled bars.
- **Fine zooming:** axis markers and `X1`/`X2`/`Y1`/`Y2` labels automatically scale down when zoomed in. Press **`N`** (or click **Labels**) to hide them completely while inspecting dense curves.

---

## Browser Compatibility

Works in any current version of Chrome, Edge, Brave, Firefox, or Safari. Classic deferred scripts are used instead of ES modules specifically so `index.html` opens cleanly over `file://` without CORS restrictions.
