/* ==========================================================================
   VADHANYA ADMIN — INTERACTIVE SVG CHART ENGINE
   Zero-dependency, offline-safe, Retina-crisp vector charts with Vadhanya's
   organic palette, smooth animations, and floating interactive tooltips.
   ========================================================================== */
(function (global) {
  let tooltipEl = null;

  function ensureTooltip() {
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.className = 'chart-tooltip';
      document.body.appendChild(tooltipEl);
    }
    return tooltipEl;
  }

  function escSvg(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function showTooltip(e, html) {
    const t = ensureTooltip();
    t.innerHTML = html;
    t.style.left = Math.min(window.innerWidth - 95, Math.max(95, e.clientX)) + 'px';
    t.style.top = Math.max(70, e.clientY - 12) + 'px';
    t.classList.add('visible');
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.classList.remove('visible');
  }

  function fmtShort(n) {
    if (n >= 100000) return '₹' + (n / 100000).toFixed(1) + 'L';
    if (n >= 1000) return '₹' + (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + 'k';
    return '₹' + Math.round(n);
  }

  function fmtINR(n) {
    return '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }

  function smoothPath(pts) {
    if (!pts.length) return '';
    if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
  }

  function areaChart(container, opts) {
    if (!container) return;
    const {
      labels = [],
      current = [],
      previous = [],
      currentName = 'Current',
      previousName = 'Previous',
      formatter = fmtINR,
      shortFormatter = fmtShort,
      height = 265,
      color = '#1F5E3B',
      prevColor = '#c79025'
    } = opts;

    const uid = 'ch' + Math.random().toString(36).slice(2, 8);
    const W = 720, H = height;
    const pad = { top: 18, right: 18, bottom: 32, left: 56 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const maxVal = Math.max(10, ...current, ...previous) * 1.15;
    const xAt = (i) => pad.left + (labels.length > 1 ? (i / (labels.length - 1)) * cw : cw / 2);
    const yAt = (v) => pad.top + ch - (v / maxVal) * ch;

    const curPts = current.map((v, i) => ({ x: xAt(i), y: yAt(v), v, label: labels[i] }));
    if (!curPts.length) {
      container.innerHTML = '';
      return;
    }
    const prevPts = previous.map((v, i) => ({ x: xAt(i), y: yAt(v), v, label: labels[i] }));
    const lineD = smoothPath(curPts);
    const prevD = previous.length ? smoothPath(prevPts) : '';
    const areaD = `${lineD} L ${curPts[curPts.length - 1].x.toFixed(1)} ${(pad.top + ch).toFixed(1)} L ${curPts[0].x.toFixed(1)} ${(pad.top + ch).toFixed(1)} Z`;

    const yTicks = 4;
    let gridSvg = '';
    for (let i = 0; i <= yTicks; i++) {
      const val = (maxVal / yTicks) * i;
      const y = yAt(val);
      gridSvg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#ebe5d8" stroke-dasharray="${i === 0 ? '' : '4 4'}"/>`;
      gridSvg += `<text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" fill="#829186" font-size="11" font-family="Inter,sans-serif">${shortFormatter(val)}</text>`;
    }

    const xLabels = labels.map((l, i) => {
      const show = labels.length <= 12 || i % 2 === 0;
      return show ? `<text x="${xAt(i)}" y="${H - 8}" text-anchor="middle" fill="#708074" font-size="11" font-family="Inter,sans-serif">${escSvg(l)}</text>` : '';
    }).join('');

    const stepW = labels.length > 1 ? cw / (labels.length - 1) : cw;
    const hits = curPts.map((pt, i) => `
      <rect class="ch-hit" data-i="${i}" x="${Math.max(pad.left, pt.x - stepW / 2)}" y="${pad.top}" width="${stepW}" height="${ch}" fill="transparent" style="cursor:pointer"/>
    `).join('');

    container.innerHTML = `
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Sales trend chart">
        <defs>
          <linearGradient id="${uid}-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.26"/>
            <stop offset="100%" stop-color="${color}" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        ${gridSvg}
        ${xLabels}
        <path d="${areaD}" fill="url(#${uid}-fill)" opacity="0" class="ch-area"/>
        ${prevD ? `<path d="${prevD}" fill="none" stroke="${prevColor}" stroke-width="2" stroke-dasharray="5 5" opacity="0.82"/>` : ''}
        <path d="${lineD}" fill="none" stroke="${color}" stroke-width="2.8" stroke-linecap="round" class="ch-line"/>
        <line id="${uid}-cross" x1="0" y1="${pad.top}" x2="0" y2="${pad.top + ch}" stroke="${color}" stroke-opacity="0.3" stroke-dasharray="3 3" visibility="hidden"/>
        <circle id="${uid}-dot" r="5" fill="${color}" stroke="#fff" stroke-width="2.5" visibility="hidden"/>
        ${prevD ? `<circle id="${uid}-pdot" r="4" fill="${prevColor}" stroke="#fff" stroke-width="2" visibility="hidden"/>` : ''}
        ${hits}
      </svg>
    `;

    const svg = container.querySelector('svg');
    const lineEl = svg.querySelector('.ch-line');
    const areaEl = svg.querySelector('.ch-area');
    if (lineEl && lineEl.getTotalLength) {
      const len = lineEl.getTotalLength();
      lineEl.style.strokeDasharray = len;
      lineEl.style.strokeDashoffset = len;
      requestAnimationFrame(() => {
        lineEl.style.transition = 'stroke-dashoffset 850ms cubic-bezier(0.22,1,0.36,1)';
        lineEl.style.strokeDashoffset = '0';
        if (areaEl) {
          areaEl.style.transition = 'opacity 700ms ease 180ms';
          areaEl.style.opacity = '1';
        }
      });
    } else if (areaEl) {
      areaEl.style.opacity = '1';
    }

    const cross = svg.querySelector(`#${uid}-cross`);
    const dot = svg.querySelector(`#${uid}-dot`);
    const pdot = svg.querySelector(`#${uid}-pdot`);

    svg.querySelectorAll('.ch-hit').forEach(hit => {
      hit.addEventListener('mousemove', (e) => {
        const i = Number(hit.dataset.i);
        const pt = curPts[i];
        const prevPt = prevPts[i];
        cross.setAttribute('x1', pt.x); cross.setAttribute('x2', pt.x); cross.setAttribute('visibility', 'visible');
        dot.setAttribute('cx', pt.x); dot.setAttribute('cy', pt.y); dot.setAttribute('visibility', 'visible');
        if (pdot && prevPt) {
          pdot.setAttribute('cx', prevPt.x); pdot.setAttribute('cy', prevPt.y); pdot.setAttribute('visibility', 'visible');
        }
        let html = `<div class="chart-tooltip-title">${escSvg(pt.label)}</div>`;
        html += `<div class="chart-tooltip-row"><span style="color:#9ad6a0">● ${escSvg(currentName)}</span><strong>${escSvg(formatter(pt.v))}</strong></div>`;
        if (prevPt) {
          html += `<div class="chart-tooltip-row"><span style="color:#f2d48b">● ${escSvg(previousName)}</span><strong>${escSvg(formatter(prevPt.v))}</strong></div>`;
        }
        showTooltip(e, html);
      });
      hit.addEventListener('mouseleave', () => {
        cross.setAttribute('visibility', 'hidden');
        dot.setAttribute('visibility', 'hidden');
        if (pdot) pdot.setAttribute('visibility', 'hidden');
        hideTooltip();
      });
    });
  }

  function barChart(container, opts) {
    if (!container) return;
    const {
      labels = [],
      values = [],
      color = '#1F5E3B',
      altColor = '#d9a441',
      height = 240,
      formatter = fmtINR,
      shortFormatter = fmtShort,
      seriesLabel = 'Value'
    } = opts;
    const W = 620, H = height;
    const pad = { top: 18, right: 16, bottom: 36, left: 52 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;
    const maxVal = Math.max(1, ...values) * 1.18;
    const slot = cw / Math.max(1, labels.length);
    const bw = Math.min(44, slot * 0.56);

    let gridSvg = '';
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const y = pad.top + ch - (val / maxVal) * ch;
      gridSvg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#ebe5d8" stroke-dasharray="${i === 0 ? '' : '4 4'}"/>`;
      gridSvg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="#829186" font-size="11" font-family="Inter,sans-serif">${shortFormatter(val)}</text>`;
    }

    const bars = labels.map((l, i) => {
      const v = values[i];
      const bh = Math.max(2, (v / maxVal) * ch);
      const x = pad.left + slot * i + (slot - bw) / 2;
      const y = pad.top + ch - bh;
      const fill = i % 2 === 1 && altColor ? color : color;
      const topFill = i === values.indexOf(Math.max(...values)) ? altColor : fill;
      return `
        <g class="bar-g" data-i="${i}" style="cursor:pointer">
          <rect x="${x}" y="${pad.top}" width="${bw}" height="${ch}" rx="7" fill="transparent"/>
          <rect class="bar-rect" x="${x}" y="${pad.top + ch}" width="${bw}" height="0" data-y="${y}" data-h="${bh}" rx="7" fill="${topFill}"/>
          <text x="${x + bw / 2}" y="${H - 12}" text-anchor="middle" fill="#6d7c71" font-size="10.5" font-family="Inter,sans-serif">${escSvg(l)}</text>
        </g>`;
    }).join('');

    container.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Bar chart">${gridSvg}${bars}</svg>`;

    requestAnimationFrame(() => {
      container.querySelectorAll('.bar-rect').forEach((r, idx) => {
        r.style.transition = `y 560ms cubic-bezier(0.22,1,0.36,1) ${idx * 40}ms, height 560ms cubic-bezier(0.22,1,0.36,1) ${idx * 40}ms`;
        r.setAttribute('y', r.dataset.y);
        r.setAttribute('height', r.dataset.h);
      });
    });

    container.querySelectorAll('.bar-g').forEach(g => {
      g.addEventListener('mousemove', (e) => {
        const i = Number(g.dataset.i);
        showTooltip(e, `<div class="chart-tooltip-title">${escSvg(labels[i])}</div><div class="chart-tooltip-row"><span>${escSvg(seriesLabel)}</span><strong>${escSvg(formatter(values[i]))}</strong></div>`);
      });
      g.addEventListener('mouseleave', hideTooltip);
    });
  }

  function donutChart(container, opts) {
    if (!container) return;
    const {
      segments = [],
      centerValue = '',
      centerLabel = '',
      valueSuffix = ''
    } = opts;
    const total = Math.max(1, segments.reduce((s, x) => s + Number(x.value || 0), 0));
    const r = 64, c = 2 * Math.PI * r;
    let offset = 0;

    const circles = segments.map((seg, i) => {
      const frac = Math.max(0, seg.value) / total;
      const dash = frac * c;
      const gap = c - dash;
      const html = `<circle cx="84" cy="84" r="${r}" fill="none" stroke="${seg.color}" stroke-width="20"
        stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"
        transform="rotate(-90 84 84)" class="donut-seg" data-i="${i}" style="cursor:pointer;transition:opacity 150ms,stroke-width 150ms"/>`;
      offset += dash;
      return html;
    }).join('');

    const legend = segments.map((seg, i) => {
      const pct = Math.round((seg.value / total) * 100);
      const pctNote = valueSuffix === '%' ? '' : ` <span style="font-weight:400;color:#829186;font-size:0.72rem">(${pct}%)</span>`;
      return `<div class="donut-leg-row" data-i="${i}">
        <span class="legend-item"><span class="legend-swatch" style="background:${seg.color};border-radius:50%"></span>${escSvg(seg.label)}</span>
        <span class="donut-leg-val">${escSvg(seg.value)}${escSvg(valueSuffix)}${pctNote}</span>
      </div>`;
    }).join('');

    container.innerHTML = `
      <div class="donut-layout">
        <div class="donut-svg-wrap">
          <svg viewBox="0 0 168 168" width="168" height="168" role="img" aria-label="Distribution donut chart">
            <circle cx="84" cy="84" r="${r}" fill="none" stroke="#efe9dc" stroke-width="20"/>
            ${circles}
          </svg>
          <div class="donut-center">
            <div class="donut-center-val">${escSvg(centerValue)}</div>
            <div class="donut-center-lbl">${escSvg(centerLabel)}</div>
          </div>
        </div>
        <div class="donut-legend">${legend}</div>
      </div>
    `;

    const segEls = container.querySelectorAll('.donut-seg');
    segEls.forEach(el => {
      el.addEventListener('mousemove', (e) => {
        const s = segments[Number(el.dataset.i)];
        const pct = ((s.value / total) * 100).toFixed(1);
        segEls.forEach(o => o.style.opacity = o === el ? '1' : '0.45');
        el.setAttribute('stroke-width', '23');
        showTooltip(e, `<div class="chart-tooltip-title">${escSvg(s.label)}</div><div class="chart-tooltip-row"><span>Count / Share</span><strong>${escSvg(s.value)}${escSvg(valueSuffix)} (${pct}%)</strong></div>`);
      });
      el.addEventListener('mouseleave', () => {
        segEls.forEach(o => { o.style.opacity = '1'; o.setAttribute('stroke-width', '20'); });
        hideTooltip();
      });
    });
  }

  function sparkline(values, color = '#1F5E3B') {
    if (!values || !values.length) return '';
    const W = 84, H = 30, pad = 3;
    const min = Math.min(...values), max = Math.max(...values);
    const span = Math.max(1, max - min);
    const pts = values.map((v, i) => ({
      x: pad + (i / Math.max(1, values.length - 1)) * (W - pad * 2),
      y: H - pad - ((v - min) / span) * (H - pad * 2)
    }));
    const d = smoothPath(pts);
    const uid = 'sp' + Math.random().toString(36).slice(2, 7);
    const area = `${d} L ${pts[pts.length - 1].x} ${H} L ${pts[0].x} ${H} Z`;
    return `<svg class="kpi-spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">
      <defs><linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.22"/><stop offset="100%" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#${uid})"/>
      <path d="${d}" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round"/>
    </svg>`;
  }

  global.VadhanyaCharts = { areaChart, barChart, donutChart, sparkline, fmtINR, fmtShort };
})(window);
