/* TraceLab — Multi-format exporter (CSV, TSV, Excel .xls, JSON, Python, MATLAB, Matrix, HTML, LaTeX, PNG overlay, Project) */
(function (CL) {
  'use strict';

  const Export = {};

  function sortData(rows, sortMode) {
    const out = rows.slice();
    if (sortMode === 'asc') out.sort((a, b) => a.x - b.x);
    else if (sortMode === 'desc') out.sort((a, b) => b.x - a.x);
    else if (sortMode === 'nn') return CL.Analysis.sortNearest(out);
    return out;
  }

  function fmt(v, scale, nf, nd) {
    return CL.Math.formatValue(v, scale, nf, nd);
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function escXml(s) {
    return String(s).replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&apos;', '"': '&quot;' }[c]));
  }

  /**
   * Build formatted export string + suggested MIME type and filename extension.
   */
  Export.build = function (datasets, mode, cal, cfg, opts) {
    const activeSets = datasets.filter(d => d.exportOn !== false && d.pts && d.pts.length > 0);
    const fmtType = opts.fmt || 'csv';
    const customSep = opts.sep || ';';
    const sortMode = opts.sort || 'none';
    const nf = opts.nf || 'auto';
    const nd = opts.nd != null ? opts.nd : 4;

    // Map each dataset to calibrated data points
    const series = activeSets.map(d => {
      let data;
      if (mode === 'pie') {
        const tot = CL.Math.parseValue(cfg.pieTotal, 'linear');
        const slices = CL.Math.pieAngles(cal[0], d.pts, cfg.pieDir, cfg.pieClose, tot);
        data = slices.map(s => ({ x: s.index, y: s.value, z: s.percent }));
      } else if (mode === 'angle') {
        data = [];
        for (let i = 0; i + 2 < d.pts.length; i += 3) {
          const deg = CL.Math.angleDeg(d.pts[i], d.pts[i + 1], d.pts[i + 2]);
          data.push({ x: Math.floor(i / 3) + 1, y: deg });
        }
      } else {
        data = d.pts.map(p => CL.Math.pixelToData(p.x, p.y, mode, cal, cfg));
        data = sortData(data, sortMode);
      }
      return { name: d.name, color: d.color, data };
    });

    const xLabel = mode === 'polar' ? 'Radius' : mode === 'pie' ? 'Slice' : mode === 'angle' ? 'Angle_ID' : mode === 'tern' ? (cfg.ternA || 'A') : 'X';
    const yLabel = mode === 'polar' ? 'Angle' : mode === 'pie' ? 'Value' : mode === 'angle' ? 'Degrees' : mode === 'tern' ? (cfg.ternB || 'B') : 'Y';
    const zLabel = mode === 'pie' ? 'Percent' : (cfg.ternC || 'C');
    const hasZ = mode === 'tern' || mode === 'pie';

    if (fmtType === 'csv' || fmtType === 'tsv' || fmtType === 'custom') {
      const sep = fmtType === 'csv' ? ',' : fmtType === 'tsv' ? '\t' : customSep;
      const ext = fmtType === 'csv' ? 'csv' : fmtType === 'tsv' ? 'tsv' : 'txt';
      const mime = fmtType === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
      const q = s => (sep === ',' && /[",\n]/.test(s)) ? `"${String(s).replace(/"/g, '""')}"` : s;

      if (series.length <= 1) {
        const s = series[0] || { data: [] };
        const hdr = hasZ ? [xLabel, yLabel, zLabel] : [xLabel, yLabel];
        const lines = [hdr.join(sep)];
        for (const p of s.data) {
          const cols = [fmt(p.x, cfg.scaleX, nf, nd), fmt(p.y, cfg.scaleY, nf, nd)];
          if (hasZ) cols.push(fmt(p.z, 'linear', nf, nd));
          lines.push(cols.join(sep));
        }
        return { text: lines.join('\r\n'), ext, mime };
      }

      // Multi-dataset aligned columns
      const maxLen = Math.max(0, ...series.map(s => s.data.length));
      const hdr = [];
      for (const s of series) {
        hdr.push(q(`${s.name}_${xLabel}`), q(`${s.name}_${yLabel}`));
        if (hasZ) hdr.push(q(`${s.name}_${zLabel}`));
      }
      const lines = [hdr.join(sep)];
      for (let i = 0; i < maxLen; i++) {
        const row = [];
        for (const s of series) {
          const p = s.data[i];
          if (p) {
            row.push(fmt(p.x, cfg.scaleX, nf, nd), fmt(p.y, cfg.scaleY, nf, nd));
            if (hasZ) row.push(fmt(p.z, 'linear', nf, nd));
          } else {
            row.push('', '');
            if (hasZ) row.push('');
          }
        }
        lines.push(row.join(sep));
      }
      return { text: lines.join('\r\n'), ext, mime };
    }

    if (fmtType === 'matrix') {
      // Shared X matrix format (ideal when Fixed X is active!)
      const xSet = new Set();
      series.forEach(s => s.data.forEach(p => { if (Number.isFinite(p.x)) xSet.add(p.x); }));
      const xs = Array.from(xSet).sort((a, b) => a - b);
      const lines = [[xLabel, ...series.map(s => s.name)].join(',')];
      const sortedSeries = series.map(s => ({ ...s, sorted: s.data.slice().sort((a, b) => a.x - b.x) }));
      for (const xv of xs) {
        const row = [fmt(xv, cfg.scaleX, nf, nd)];
        for (const s of sortedSeries) {
          const match = s.sorted.find(p => Math.abs(p.x - xv) <= 1e-9 * Math.max(1, Math.abs(xv)));
          if (match) row.push(fmt(match.y, cfg.scaleY, nf, nd));
          else {
            const iv = CL.Analysis.interpAtX(s.sorted, xv);
            row.push(Number.isFinite(iv) ? fmt(iv, cfg.scaleY, nf, nd) : '');
          }
        }
        lines.push(row.join(','));
      }
      return { text: lines.join('\r\n'), ext: 'csv', mime: 'text/csv;charset=utf-8' };
    }

    if (fmtType === 'excel') {
      // Clean SpreadsheetML Excel workbook (.xls) with unique sheet names, exact numbers, & formatted dates
      const usedNames = new Set();
      const uniqueSheetName = (raw, idx) => {
        const base = (String(raw || `Dataset_${idx + 1}`).replace(/[\\/?*[\]:]/g, '_').trim() || `Dataset_${idx + 1}`).slice(0, 26);
        let cand = base, k = 2;
        while (usedNames.has(cand.toLowerCase())) {
          const suf = `_${k++}`;
          cand = base.slice(0, 31 - suf.length) + suf;
        }
        usedNames.add(cand.toLowerCase());
        return escXml(cand);
      };
      const cellFor = (v, scale) => {
        if (!Number.isFinite(v)) return `<Cell><Data ss:Type="String"></Data></Cell>`;
        if (scale === 'date') {
          return `<Cell><Data ss:Type="String">${escXml(fmt(v, scale, nf, nd))}</Data></Cell>`;
        }
        const outVal = (nf === 'exact' || nf === 'auto') ? Number(v.toPrecision(12)) : Number(fmt(v, scale, nf, nd));
        if (Number.isFinite(outVal)) {
          return `<Cell><Data ss:Type="Number">${outVal}</Data></Cell>`;
        }
        return `<Cell><Data ss:Type="String">${escXml(fmt(v, scale, nf, nd))}</Data></Cell>`;
      };
      const sheets = [];
      series.forEach((s, idx) => {
        const safeName = uniqueSheetName(s.name, idx);
        let rowsXml = `<Row><Cell><Data ss:Type="String">${escXml(xLabel)}</Data></Cell><Cell><Data ss:Type="String">${escXml(yLabel)}</Data></Cell>${hasZ ? `<Cell><Data ss:Type="String">${escXml(zLabel)}</Data></Cell>` : ''}</Row>`;
        for (const p of s.data) {
          rowsXml += `<Row>${cellFor(p.x, cfg.scaleX)}${cellFor(p.y, cfg.scaleY)}${hasZ ? cellFor(p.z, 'linear') : ''}</Row>`;
        }
        sheets.push(`<Worksheet ss:Name="${safeName}"><Table>${rowsXml}</Table></Worksheet>`);
      });
      // Add a Combined side-by-side sheet when exporting multiple datasets
      if (series.length > 1) {
        const maxLen = Math.max(0, ...series.map(s => s.data.length));
        let hdr = '';
        series.forEach(s => {
          hdr += `<Cell><Data ss:Type="String">${escXml(s.name + '_' + xLabel)}</Data></Cell><Cell><Data ss:Type="String">${escXml(s.name + '_' + yLabel)}</Data></Cell>`;
          if (hasZ) hdr += `<Cell><Data ss:Type="String">${escXml(s.name + '_' + zLabel)}</Data></Cell>`;
        });
        let rowsXml = `<Row>${hdr}</Row>`;
        for (let i = 0; i < maxLen; i++) {
          let row = '';
          series.forEach(s => {
            const p = s.data[i];
            if (p) row += cellFor(p.x, cfg.scaleX) + cellFor(p.y, cfg.scaleY) + (hasZ ? cellFor(p.z, 'linear') : '');
            else row += `<Cell><Data ss:Type="String"></Data></Cell><Cell><Data ss:Type="String"></Data></Cell>${hasZ ? `<Cell><Data ss:Type="String"></Data></Cell>` : ''}`;
          });
          rowsXml += `<Row>${row}</Row>`;
        }
        sheets.unshift(`<Worksheet ss:Name="${uniqueSheetName('All_Series', 0)}"><Table>${rowsXml}</Table></Worksheet>`);
      }
      const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>` +
        `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
        sheets.join('') + `</Workbook>`;
      return { text: xml, ext: 'xls', mime: 'application/vnd.ms-excel' };
    }

    if (fmtType === 'json') {
      const cleanNum = (v, scale) => {
        if (!Number.isFinite(v)) return null;
        if (scale === 'date') return fmt(v, scale, nf, nd);
        return nf === 'exact' || nf === 'auto' ? Number(v.toPrecision(12)) : Number(fmt(v, scale, nf, nd));
      };
      const payload = {
        app: 'TraceLab',
        mode,
        exportedAt: new Date().toISOString(),
        datasets: series.map(s => ({
          name: s.name,
          color: s.color,
          points: s.data.map(p => hasZ
            ? { [xLabel]: cleanNum(p.x, cfg.scaleX), [yLabel]: cleanNum(p.y, cfg.scaleY), [zLabel]: cleanNum(p.z, 'linear') }
            : { x: cleanNum(p.x, cfg.scaleX), y: cleanNum(p.y, cfg.scaleY) })
        }))
      };
      return { text: JSON.stringify(payload, null, 2), ext: 'json', mime: 'application/json' };
    }

    if (fmtType === 'python') {
      const lines = ['import numpy as np', '', 'data = {'];
      for (const s of series) {
        const rows = s.data.map(p => `[${fmt(p.x, cfg.scaleX, nf, nd)}, ${fmt(p.y, cfg.scaleY, nf, nd)}${hasZ ? `, ${fmt(p.z, 'linear', nf, nd)}` : ''}]`).join(', ');
        lines.push(`    ${JSON.stringify(s.name)}: np.array([${rows}]),`);
      }
      lines.push('}');
      return { text: lines.join('\n'), ext: 'py', mime: 'text/x-python' };
    }

    if (fmtType === 'matlab') {
      const lines = ['% Generated by TraceLab'];
      series.forEach((s, idx) => {
        const varName = (s.name.replace(/[^a-zA-Z0-9_]/g, '_') || `dataset_${idx + 1}`).replace(/^[0-9]/, 'd_$&');
        const rows = s.data.map(p => `  ${fmt(p.x, cfg.scaleX, nf, nd)}, ${fmt(p.y, cfg.scaleY, nf, nd)}${hasZ ? `, ${fmt(p.z, 'linear', nf, nd)}` : ''}`).join(';\n');
        lines.push(`${varName} = [\n${rows}\n];`);
      });
      return { text: lines.join('\n\n'), ext: 'm', mime: 'text/plain' };
    }

    if (fmtType === 'html') {
      const parts = ['<!DOCTYPE html><html><head><meta charset="utf-8"><title>TraceLab Export</title><style>body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a}table{border-collapse:collapse;margin-bottom:24px;font-variant-numeric:tabular-nums}th,td{border:1px solid #e2e8f0;padding:6px 12px;text-align:right}th{background:#f8fafc;text-align:center}</style></head><body>'];
      for (const s of series) {
        parts.push(`<h3>${escHtml(s.name)}</h3><table><thead><tr><th>${escHtml(xLabel)}</th><th>${escHtml(yLabel)}</th>${hasZ ? `<th>${escHtml(zLabel)}</th>` : ''}</tr></thead><tbody>`);
        for (const p of s.data) {
          parts.push(`<tr><td>${fmt(p.x, cfg.scaleX, nf, nd)}</td><td>${fmt(p.y, cfg.scaleY, nf, nd)}</td>${hasZ ? `<td>${fmt(p.z, 'linear', nf, nd)}</td>` : ''}</tr>`);
        }
        parts.push('</tbody></table>');
      }
      parts.push('</body></html>');
      return { text: parts.join('\n'), ext: 'html', mime: 'text/html' };
    }

    if (fmtType === 'latex') {
      const blocks = [];
      for (const s of series) {
        const cols = hasZ ? 'ccc' : 'cc';
        const hdr = hasZ ? `${xLabel} & ${yLabel} & ${zLabel}` : `${xLabel} & ${yLabel}`;
        const rows = s.data.map(p => `${fmt(p.x, cfg.scaleX, nf, nd)} & ${fmt(p.y, cfg.scaleY, nf, nd)}${hasZ ? ` & ${fmt(p.z, 'linear', nf, nd)}` : ''} \\\\`).join('\n');
        blocks.push(`% ${s.name}\n\\begin{tabular}{${cols}}\n\\hline\n${hdr} \\\\\n\\hline\n${rows}\n\\hline\n\\end{tabular}`);
      }
      return { text: blocks.join('\n\n'), ext: 'tex', mime: 'text/plain' };
    }

    return { text: '', ext: 'txt', mime: 'text/plain' };
  };

  Export.downloadBlob = function (content, filename, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  CL.Export = Export;
})(window.TraceLab = window.TraceLab || {});
