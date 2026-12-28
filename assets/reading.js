/* The sentence above each chart, computed from the rows the query returned.
   A prepared question carries a template written for it; its slots are filled from the live result:
     {0.region}  {last.revenue}  {max(revenue).month}  {min(growth_pct).region}  {sum(revenue)}  {n}
   ROW is a row number (0 = first), first, last, or the row where a column is highest / lowest. A value is
   formatted by the unit of its column; "|full" asks for the exact figure. Any other result (your own SQL, the
   reference query) gets a plain reading of its highest and lowest rows. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Reading = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const SLOT = /\{([^{}]+)\}/g;
  const EXTREME = /^(max|min)\(([A-Za-z0-9_]+)\)$/;

  function pickRow(which, columns, rows) {
    if (which === 'first') return rows[0];
    if (which === 'last') return rows[rows.length - 1];
    if (/^-?\d+$/.test(which)) return rows[+which < 0 ? rows.length + +which : +which];
    const m = EXTREME.exec(which);
    if (!m) return undefined;
    const i = columns.indexOf(m[2]);
    if (i < 0) return undefined;
    let best;
    rows.forEach(r => {
      if (typeof r[i] !== 'number') return;
      if (best === undefined || (m[1] === 'max' ? r[i] > best[i] : r[i] < best[i])) best = r;
    });
    return best;
  }
  function show(value, name, values, fmt, exact) {
    if (value === null || value === undefined) return 'Unknown';
    if (fmt.columnKind(name, values) === 'time') return fmt.timeFull(value);
    if (typeof value !== 'number') return String(value);
    const unit = fmt.unitOf(name);
    return exact || unit === 'count' ? fmt.full(value, unit) : fmt.compact(value, unit);
  }

  /* Fill a template. Returns '' when a slot does not fit this result, so a stale template is never shown. */
  function render(template, columns, rows, fmt) {
    if (!template || !rows.length) return '';
    let ok = true;
    const text = template.replace(SLOT, (whole, body) => {
      const parts = body.split('|'), expr = parts[0].trim(), exact = parts[1] === 'full';
      if (expr === 'n') return rows.length.toLocaleString('en-US');
      const sum = /^sum\(([A-Za-z0-9_]+)\)$/.exec(expr);
      const dot = expr.lastIndexOf('.');
      const name = sum ? sum[1] : expr.slice(dot + 1);
      const i = columns.indexOf(name);
      if (i < 0 || (!sum && dot < 0)) { ok = false; return ''; }
      const values = rows.map(r => r[i]);
      if (sum) return show(values.reduce((a, v) => a + (typeof v === 'number' ? v : 0), 0), name, values, fmt, exact);
      const row = pickRow(expr.slice(0, dot), columns, rows);
      if (!row) { ok = false; return ''; }
      return show(row[i], name, values, fmt, exact);
    });
    return ok ? text : '';
  }

  /* Column references of a template, for the build-time check that they exist. */
  function slots(template) {
    const out = [];
    String(template || '').replace(SLOT, (whole, body) => {
      const expr = body.split('|')[0].trim();
      if (expr === 'n') return '';
      const sum = /^sum\(([A-Za-z0-9_]+)\)$/.exec(expr);
      if (sum) { out.push(sum[1]); return ''; }
      const dot = expr.lastIndexOf('.'), m = EXTREME.exec(expr.slice(0, dot));
      if (m) out.push(m[2]);
      out.push(expr.slice(dot + 1));
      return '';
    });
    return out;
  }

  /* A reading that needs no template: the highest and lowest rows of what is plotted. */
  function generic(spec, columns, rows, fmt) {
    if (!spec || !rows.length || (spec.type !== 'bar' && spec.type !== 'line')) return '';
    const y = spec.y[0], yi = columns.indexOf(y), xi = columns.indexOf(spec.x);
    const si = spec.series ? columns.indexOf(spec.series) : -1;
    const hi = pickRow('max(' + y + ')', columns, rows), lo = pickRow('min(' + y + ')', columns, rows);
    if (!hi || !lo || hi === lo) return '';
    const cell = (row, i) => show(row[i], columns[i], rows.map(r => r[i]), fmt, false);
    const where = row => cell(row, xi) + (si >= 0 ? ' (' + cell(row, si) + ')' : '');
    const what = fmt.humanize(y);
    if (spec.type === 'line') return what + ' is highest in ' + where(hi) + ' at ' + cell(hi, yi) + ' and lowest in ' + where(lo) + ' at ' + cell(lo, yi) + '.';
    return where(hi) + ' is highest at ' + cell(hi, yi) + '; ' + where(lo) + ' is lowest at ' + cell(lo, yi) + ' (' + what.toLowerCase() + ').';
  }

  /* What the marks measure, when the question did not bring a label of its own. */
  function caption(spec, fmt) {
    if (!spec || (spec.type !== 'bar' && spec.type !== 'line')) return '';
    return spec.y.map(fmt.humanize).join(', ') + ' by ' + fmt.humanize(spec.x).toLowerCase() +
      (spec.series ? ', one line per ' + fmt.humanize(spec.series).toLowerCase() : '');
  }

  return { render, slots, generic, caption };
});
