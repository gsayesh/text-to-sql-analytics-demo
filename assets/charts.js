/* Small dependency-free SVG charts: line, bar (vertical / horizontal, grouped), number tiles and a table.
   Thin marks, hairline grid, one axis, values in text ink, hover read-outs, and a table view for everything. */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let currency = '$';

  function svg(name, attrs, parent, text) {
    const node = document.createElementNS(NS, name);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  function html(name, cls, parent, text) {
    const node = document.createElement(name);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }

  /* ---------- formatting ---------- */
  function num(v, min, max) {
    return v.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max });
  }
  function full(v, unit) {
    if (v === null || v === undefined) return '–';
    if (typeof v !== 'number') return String(v);
    if (unit === 'percent') return num(v, 0, 2) + '%';
    const whole = Number.isInteger(v);
    if (unit === 'money') return (v < 0 ? '−' : '') + currency + num(Math.abs(v), whole ? 0 : 2, 2);
    return (v < 0 ? '−' : '') + num(Math.abs(v), 0, 2);
  }
  function compact(v, unit, forceCompact, digits) {
    if (v === null || v === undefined) return '–';
    const a = Math.abs(v), sign = v < 0 ? '−' : '';
    if (unit === 'percent') return sign + (digits === undefined ? num(a, 0, a < 100 ? 1 : 0) : num(a, digits, digits)) + '%';
    let s;
    if (a >= 1e6) s = num(a / 1e6, 0, 2) + 'M';
    else if (a >= 1e4 || (forceCompact && a >= 1e3)) s = num(a / 1e3, 0, a >= 1e5 ? 0 : 1) + 'K';
    else s = num(a, 0, a < 100 ? 2 : 0);
    return sign + (unit === 'money' ? currency : '') + s;
  }
  function humanize(name) {
    const words = String(name).split('_').filter(Boolean).map(w => {
      if (w === 'pct' || w === 'percent') return '%';
      if (w === 'avg') return 'avg.';
      if (w === 'id') return 'ID';
      if (/^q[1-4]$/.test(w)) return w.toUpperCase();
      return w;
    });
    const s = words.join(' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function timeFull(v) {
    const s = String(v);
    let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return MON[+m[2] - 1] + ' ' + (+m[3]) + ', ' + m[1];
    if ((m = /^(\d{4})-(\d{2})$/.exec(s))) return MON[+m[2] - 1] + ' ' + m[1];
    if ((m = /^(\d{4})-Q([1-4])$/.exec(s))) return 'Q' + m[2] + ' ' + m[1];
    if (/^(0?[1-9]|1[0-2])$/.test(s)) return MON[+s - 1];
    return s;
  }
  function timeTick(v, first) {
    const s = String(v);
    let m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return MON[+m[2] - 1] + ' ' + (+m[3]);
    if ((m = /^(\d{4})-(\d{2})$/.exec(s))) return MON[+m[2] - 1] + (first || m[2] === '01' ? ' ’' + m[1].slice(2) : '');
    if ((m = /^(\d{4})-Q([1-4])$/.exec(s))) return 'Q' + m[2] + ' ’' + m[1].slice(2);
    if (/^(0?[1-9]|1[0-2])$/.test(s)) return MON[+s - 1];
    return s;
  }
  function niceTicks(lo, hi, count) {
    if (lo === hi) { lo = Math.min(lo, 0); hi = hi === lo ? lo + 1 : hi; }
    const raw = (hi - lo) / count, mag = Math.pow(10, Math.floor(Math.log10(raw))), norm = raw / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    const ticks = [];
    for (let v = Math.floor(lo / step + 1e-9) * step; v <= hi + step * (1 - 1e-9); v += step) ticks.push(+v.toFixed(8));
    return ticks;
  }
  function clip(text, maxChars) {
    text = String(text);
    return text.length > maxChars ? text.slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…' : text;
  }
  /* A long label goes on two lines, broken at a space, so its end (a year, a size) stays readable. */
  function twoLines(text, maxChars) {
    text = String(text);
    if (text.length <= maxChars) return [text];
    const at = text.lastIndexOf(' ', maxChars);
    if (at < 1) return [clip(text, maxChars)];
    return [text.slice(0, at), clip(text.slice(at + 1), maxChars)];
  }

  /* ---------- shared chrome ---------- */
  function innerWidth(container) {
    const cs = getComputedStyle(container);
    const w = container.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    return Math.max(260, Math.floor(w || 640));
  }
  function frame(container, height, label) {
    container.textContent = '';
    container.classList.add('viz');
    const width = innerWidth(container);
    const plot = html('div', 'viz-plot', container);
    const node = svg('svg', { viewBox: '0 0 ' + width + ' ' + height, width: width, height: height, role: 'img',
                              'aria-label': label || 'Chart' }, plot);
    const tip = html('div', 'viz-tip', plot);
    tip.hidden = true;
    return { width, height, node, plot, tip };
  }
  function legend(container, names, shape) {
    const box = html('div', 'viz-legend', null);
    names.forEach((name, i) => {
      const item = html('span', 'viz-legend-item', box);
      const key = html('i', 'viz-key viz-key-' + shape, item);
      key.style.background = SERIES[i];
      html('span', '', item, name);
    });
    container.insertBefore(box, container.firstChild);
  }
  function showTip(f, title, rows, x, y, shape) {
    f.tip.textContent = '';
    html('div', 'viz-tip-title', f.tip, title);
    rows.forEach(r => {
      const line = html('div', 'viz-tip-row', f.tip);
      if (r.color) { const k = html('i', 'viz-key viz-key-' + shape, line); k.style.background = r.color; }
      html('b', '', line, r.value);
      if (r.name) html('span', '', line, r.name);
    });
    f.tip.hidden = false;
    const w = f.tip.offsetWidth, h = f.tip.offsetHeight;
    let left = x + 14;
    if (left + w > f.width - 4) left = x - w - 14;
    f.tip.style.left = Math.max(4, left) + 'px';
    f.tip.style.top = Math.max(4, Math.min(f.height - h - 4, y - h / 2)) + 'px';
  }
  function yAxis(f, ticks, y, left, right, unit) {
    const big = Math.max(Math.abs(ticks[0]), Math.abs(ticks[ticks.length - 1])) >= 10000;
    ticks.forEach(t => {
      svg('line', { x1: left, x2: right, y1: y(t), y2: y(t), class: t === 0 ? 'viz-base' : 'viz-grid' }, f.node);
      svg('text', { x: left - 8, y: y(t) + 4, 'text-anchor': 'end', class: 'viz-tick' }, f.node, compact(t, unit, big));
    });
  }
  function axisWidth(ticks, unit) {
    const big = Math.max(Math.abs(ticks[0]), Math.abs(ticks[ticks.length - 1])) >= 10000;
    return Math.max.apply(null, ticks.map(t => compact(t, unit, big).length)) * 7 + 14;
  }

  /* ---------- line ---------- */
  function line(container, data) {
    const n = data.x.length, multi = data.series.length > 1;
    const f = frame(container, innerWidth(container) < 520 ? 270 : 340, data.label);
    if (multi) legend(container, data.series.map(s => s.name), 'line');
    const all = [];
    data.series.forEach(s => s.values.forEach(v => { if (v !== null && v !== undefined) all.push(v); }));
    let lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    if (lo >= 0 && lo <= hi * 0.5) lo = 0;
    const ticks = niceTicks(lo, hi, 4);
    lo = ticks[0]; hi = ticks[ticks.length - 1];

    const last = data.series.map(s => { for (let i = n - 1; i >= 0; i--) if (s.values[i] != null) return i; return -1; });
    const endLabels = f.width >= 520 && data.series.length <= 4;
    const endText = data.series.map((s, i) => !endLabels || last[i] < 0 ? '' :
      (multi ? clip(s.name, 18) : compact(s.values[last[i]], data.unit)));
    const m = { top: 14, bottom: 30, left: axisWidth(ticks, data.unit),
                right: endLabels ? Math.min(150, Math.max.apply(null, endText.map(t => t.length)) * 6.6 + 18) : 14 };
    const pw = f.width - m.left - m.right, ph = f.height - m.top - m.bottom;
    const x = i => m.left + (n === 1 ? pw / 2 : (i * pw) / (n - 1));
    const y = v => m.top + ph - ((v - lo) / (hi - lo)) * ph;

    yAxis(f, ticks, y, m.left, m.left + pw, data.unit);
    if (lo !== 0) svg('line', { x1: m.left, x2: m.left + pw, y1: m.top + ph, y2: m.top + ph, class: 'viz-base' }, f.node);
    const every = [1, 2, 3, 4, 6, 12, 24, 36].find(s => n / s <= Math.max(2, Math.floor(pw / 62))) || Math.ceil(n / 4);
    for (let i = 0; i < n; i += every) {
      svg('text', { x: x(i), y: f.height - 9, 'text-anchor': i === 0 ? 'start' : 'middle', class: 'viz-tick' }, f.node,
        timeTick(data.x[i], i === 0));
    }

    data.series.forEach((s, si) => {
      let d = '', pen = false, firstI = -1;
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) { pen = false; return; }
        d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
        pen = true;
        if (firstI < 0) firstI = i;
      });
      if (!multi && firstI >= 0 && lo === 0) {        // an area only means something when it starts at zero
        svg('path', { d: d + 'L' + x(last[si]).toFixed(1) + ' ' + (m.top + ph) + 'L' + x(firstI).toFixed(1) + ' ' + (m.top + ph) + 'Z',
                      fill: SERIES[si], opacity: 0.1 }, f.node);
      }
      svg('path', { d: d, fill: 'none', stroke: SERIES[si], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, f.node);
    });
    // end markers and direct labels (kept only when the ends sit apart)
    const ends = data.series.map((s, si) => last[si] < 0 ? null : { si, x: x(last[si]), y: y(s.values[last[si]]) }).filter(Boolean);
    const sorted = ends.slice().sort((a, b) => a.y - b.y);
    const apart = sorted.every((e, i) => i === 0 || e.y - sorted[i - 1].y >= 15);
    ends.forEach(e => {
      svg('circle', { cx: e.x, cy: e.y, r: 4, fill: SERIES[e.si], class: 'viz-dot' }, f.node);
      if (endLabels && apart) svg('text', { x: e.x + 9, y: e.y + 4, class: 'viz-label' }, f.node, endText[e.si]);
    });

    const cross = svg('line', { y1: m.top, y2: m.top + ph, class: 'viz-cross', visibility: 'hidden' }, f.node);
    const dots = data.series.map((s, si) => svg('circle', { r: 4, fill: SERIES[si], class: 'viz-dot', visibility: 'hidden' }, f.node));
    const hit = svg('rect', { x: m.left - 6, y: m.top, width: pw + 12, height: ph + m.bottom, fill: 'transparent' }, f.node);
    function move(ev) {
      const box = f.node.getBoundingClientRect();
      const px = (ev.clientX - box.left) * (f.width / box.width);
      const i = Math.max(0, Math.min(n - 1, Math.round(((px - m.left) / pw) * (n - 1))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      const rows = [];
      data.series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null || v === undefined) { dots[si].setAttribute('visibility', 'hidden'); return; }
        dots[si].setAttribute('cx', x(i)); dots[si].setAttribute('cy', y(v)); dots[si].setAttribute('visibility', 'visible');
        rows.push({ color: multi ? SERIES[si] : null, value: full(v, data.unit), name: multi ? s.name : '', v: v });
      });
      if (multi) rows.sort((a, b) => b.v - a.v);
      showTip(f, timeFull(data.x[i]), rows, x(i), m.top + ph / 2, 'line');
    }
    function leave() {
      cross.setAttribute('visibility', 'hidden');
      dots.forEach(d => d.setAttribute('visibility', 'hidden'));
      f.tip.hidden = true;
    }
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', leave);
  }

  /* ---------- bars ---------- */
  function roundedBar(x, y, w, h, r, end) {       // end: which side is the data end: up | down | right | left
    r = Math.min(r, w / 2, h / 2);
    if (end === 'up') return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
    if (end === 'down') return `M${x} ${y}V${y + h - r}Q${x} ${y + h} ${x + r} ${y + h}H${x + w - r}Q${x + w} ${y + h} ${x + w} ${y + h - r}V${y}Z`;
    if (end === 'right') return `M${x} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x}Z`;
    return `M${x + w} ${y}H${x + r}Q${x} ${y} ${x} ${y + r}V${y + h - r}Q${x} ${y + h} ${x + r} ${y + h}H${x + w}Z`;
  }
  function bar(container, data) {
    const n = data.labels.length, k = data.series.length, multi = k > 1;
    const narrow = innerWidth(container) < 520;
    const horizontal = data.orientation === 'h' || (narrow && n > 4);
    const all = [0];
    data.series.forEach(s => s.values.forEach(v => { if (v != null) all.push(v); }));
    const ticks = niceTicks(Math.min.apply(null, all), Math.max.apply(null, all), horizontal ? 3 : 4);
    // ranked bars with a value on every tip need no axis, so they use the full width
    const tight = horizontal && !multi && Math.max.apply(null, all) > Math.min.apply(null, all);
    const lo = tight ? Math.min.apply(null, all) : ticks[0], hi = tight ? Math.max.apply(null, all) : ticks[ticks.length - 1];
    const tipRows = i => data.series.map((s, si) => ({ color: multi ? SERIES[si] : null, value: full(s.values[i], data.unit),
                                                       name: multi ? s.name : '' }));
    const fractional = data.unit === 'percent' && data.series[0].values.some(v => v != null && !Number.isInteger(v));
    const tipLabel = v => (fractional ? compact(v, data.unit, false, 1) : compact(v, data.unit));
    let f;
    if (horizontal) {
      const roomy = narrow ? 34 : Math.max(32, Math.min(52, Math.floor(300 / n)));
      const thick = multi ? Math.max(8, Math.min(12, 30 / k)) : (roomy >= 44 ? 20 : 16);
      const width = innerWidth(container);
      const labelW = Math.min(width * (narrow ? 0.42 : 0.32), Math.max.apply(null, data.labels.map(l => String(l).length)) * 6.9 + 14);
      const maxChars = Math.floor((labelW - 12) / 6.6);
      const names = data.labels.map(l => twoLines(l, maxChars));
      const rowH = Math.max(roomy, k * (thick + 2) + 16, names.some(l => l.length > 1) ? 40 : 0);
      const valueW = multi ? 14 : Math.max.apply(null, data.series[0].values.map(v => tipLabel(v).length)) * 7.2 + 12;
      f = frame(container, n * rowH + (multi ? 30 : 12), data.label);
      if (multi) legend(container, data.series.map(s => s.name), 'box');
      const negW = lo < 0 ? valueW : 0;
      const left = labelW + negW, pw = f.width - left - valueW;
      const x = v => left + ((v - lo) / (hi - lo)) * pw;
      if (multi) ticks.forEach(t => {
        svg('line', { x1: x(t), x2: x(t), y1: 4, y2: n * rowH + 4, class: t === 0 ? 'viz-base' : 'viz-grid' }, f.node);
        svg('text', { x: x(t), y: n * rowH + 22, 'text-anchor': 'middle', class: 'viz-tick' }, f.node, compact(t, data.unit, hi >= 10000));
      });
      else svg('line', { x1: x(0), x2: x(0), y1: 2, y2: n * rowH + 6, class: 'viz-base' }, f.node);
      data.labels.forEach((label, i) => {
        const top = 4 + i * rowH, g = svg('g', { class: 'viz-band' }, f.node);
        const text = svg('text', { x: labelW - 10, y: top + rowH / 2 + 4, 'text-anchor': 'end', class: 'viz-cat' }, g,
          names[i].length === 1 ? names[i][0] : undefined);
        if (names[i].length > 1) names[i].forEach((part, li) => svg('tspan', { x: labelW - 10, y: top + rowH / 2 - 3 + li * 15 }, text, part));
        svg('title', {}, text, String(label));
        data.series.forEach((s, si) => {
          const v = s.values[i];
          if (v === null || v === undefined) return;
          const by = top + (rowH - k * thick - (k - 1) * 2) / 2 + si * (thick + 2);
          const x0 = Math.min(x(0), x(v)), w = Math.max(1.5, Math.abs(x(v) - x(0)));
          svg('path', { d: roundedBar(x0, by, w, thick, 4, v < 0 ? 'left' : 'right'), fill: SERIES[si], class: 'viz-bar' }, g);
          if (!multi) svg('text', { x: v < 0 ? x0 - 7 : x0 + w + 7, y: by + thick / 2 + 4, 'text-anchor': v < 0 ? 'end' : 'start',
                                    class: 'viz-label' }, g, tipLabel(v));
        });
        const hit = svg('rect', { x: 0, y: top, width: f.width, height: rowH, fill: 'transparent' }, g);
        hit.addEventListener('pointermove', () => showTip(f, String(label), tipRows(i), left + pw * 0.45, top + rowH / 2, 'box'));
        hit.addEventListener('pointerleave', () => { f.tip.hidden = true; });
      });
      return;
    }
    f = frame(container, narrow ? 270 : 340, data.label);
    if (multi) legend(container, data.series.map(s => s.name), 'box');
    const m = { top: 22, bottom: 34, left: axisWidth(ticks, data.unit), right: 10 };
    const pw = Math.min(f.width - m.left - m.right, n * (multi ? 132 : 104)), ph = f.height - m.top - m.bottom;
    const band = pw / n;
    const thick = Math.max(6, Math.min(24, multi ? (band * 0.7 - (k - 1) * 2) / k : band * 0.5));
    const y = v => m.top + ph - ((v - lo) / (hi - lo)) * ph;
    yAxis(f, ticks, y, m.left, m.left + pw, data.unit);
    const maxChars = Math.max(3, Math.floor(band / 6.4));
    data.labels.forEach((label, i) => {
      const cx = m.left + band * (i + 0.5), g = svg('g', { class: 'viz-band' }, f.node);
      const shown = data.time ? timeTick(label, i === 0) : clip(label, maxChars);
      svg('text', { x: cx, y: f.height - 11, 'text-anchor': 'middle', class: 'viz-cat' }, g, shown);
      data.series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null || v === undefined) return;
        const bx = cx - (k * thick + (k - 1) * 2) / 2 + si * (thick + 2);
        const y0 = Math.min(y(0), y(v)), h = Math.max(1.5, Math.abs(y(v) - y(0)));
        svg('path', { d: roundedBar(bx, y0, thick, h, 4, v < 0 ? 'down' : 'up'), fill: SERIES[si], class: 'viz-bar' }, g);
        if (!multi && band >= 44) svg('text', { x: cx, y: v < 0 ? y0 + h + 15 : y0 - 7, 'text-anchor': 'middle', class: 'viz-label' }, g,
          tipLabel(v));
      });
      const hit = svg('rect', { x: m.left + band * i, y: m.top - 10, width: band, height: ph + m.bottom + 10, fill: 'transparent' }, g);
      hit.addEventListener('pointermove', () => showTip(f, data.time ? timeFull(label) : String(label), tipRows(i), cx, m.top + ph / 2, 'box'));
      hit.addEventListener('pointerleave', () => { f.tip.hidden = true; });
    });
  }

  /* ---------- number tiles ---------- */
  function number(container, data) {
    container.textContent = '';
    container.classList.remove('viz');
    const wrap = html('div', 'tiles tiles-' + data.tiles.length, container);
    if (data.caption) html('div', 'tiles-caption', wrap, data.caption);
    const row = html('div', 'tiles-row', wrap);
    data.tiles.forEach((t, i) => {
      const tile = html('div', 'tile' + (data.tiles.length === 1 || i === data.tiles.length - 1 ? ' tile-lead' : ''), row);
      html('div', 'tile-label', tile, humanize(t.name));
      const short = compact(t.value, t.unit), exact = full(t.value, t.unit);
      html('div', 'tile-value', tile, short);
      if (exact !== short) html('div', 'tile-exact', tile, exact);
    });
  }

  /* ---------- table ---------- */
  function table(container, columns, rows, kinds, units, limit) {
    container.textContent = '';
    container.classList.remove('viz');
    const scroller = html('div', 'grid-scroll', container);
    const t = html('table', 'grid', scroller);
    const head = html('tr', '', html('thead', '', t));
    columns.forEach((c, i) => {
      const th = html('th', kinds[i] === 'number' ? 'num' : '', head);
      String(c).split('_').forEach((part, j, all) => {          // on a phone a long column name may break after an underscore
        const last = j === all.length - 1;
        th.appendChild(document.createTextNode(part + (last ? '' : '_')));
        if (!last) th.appendChild(document.createElement('wbr'));
      });
    });
    const body = html('tbody', '', t);
    rows.slice(0, limit).forEach(r => {
      const tr = html('tr', '', body);
      r.forEach((v, i) => {
        const isNum = kinds[i] === 'number' && typeof v === 'number';
        const td = html('td', isNum ? 'num' : (v === null ? 'null' : ''), tr,
          v === null ? 'NULL' : (isNum ? full(v, units[i]) : String(v)));
        if (!isNum && typeof v === 'number') td.className = 'num plain';
      });
    });
    if (rows.length > limit) html('p', 'grid-more', container, 'Showing the first ' + limit + ' of ' + rows.length.toLocaleString('en-US') + ' rows.');
  }

  root.Charts = { line, bar, number, table, full, compact, humanize, timeFull, SERIES, setCurrency: c => { currency = c; } };
})(window);
