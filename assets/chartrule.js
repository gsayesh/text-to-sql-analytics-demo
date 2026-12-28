/* Result shape -> chart type. The same rule the Python pipeline applies (kept in step by a parity test).
   Looks only at column names and values, never at the question. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChartRule = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_BARS = 30, MAX_SERIES = 8, MAX_LINES_SAME_UNIT = 6, MAX_BAR_GROUP = 4;
  const TIME_PATTERNS = [/^\d{4}-\d{2}-\d{2}$/, /^\d{4}-\d{2}$/, /^\d{4}-Q[1-4]$/, /^\d{4}-W\d{2}$/, /^(19|20)\d{2}$/];
  const MONTH_TEXT = /^(0?[1-9]|1[0-2])$/;
  const MONTH_NAMES = new Set(['month', 'month_num', 'month_number', 'month_of_year', 'calendar_month']);
  const YEAR_NAMES = new Set(['year', 'yr', 'order_year', 'calendar_year']);
  const PERCENT = /pct|percent|share|rate|ratio|growth/i;
  const MONEY = /revenue|sales|amount|total|price|cost|value|refund|margin|profit|spend|aov/i;

  function unitOf(name) {
    if (PERCENT.test(name)) return 'percent';
    if (MONEY.test(name)) return 'money';
    return 'count';
  }

  function columnKind(name, values) {
    const vals = values.filter(v => v !== null && v !== undefined);
    const lname = String(name).toLowerCase();
    if (!vals.length) return 'category';
    if (vals.every(v => typeof v === 'number')) {
      const whole = vals.every(Number.isInteger);
      if (lname === 'id' || lname.endsWith('_id')) return 'id';
      if (whole && (YEAR_NAMES.has(lname) || lname.endsWith('_year')) && vals.every(v => v >= 1900 && v <= 2100)) return 'time';
      if (whole && MONTH_NAMES.has(lname) && vals.every(v => v >= 1 && v <= 12)) return 'time';
      return 'number';
    }
    if (vals.every(v => typeof v === 'string')) {
      if (TIME_PATTERNS.some(p => vals.every(v => p.test(v)))) return 'time';
      if (MONTH_NAMES.has(lname) && vals.every(v => MONTH_TEXT.test(v))) return 'time';
    }
    return 'category';
  }

  function monotonic(values) {
    const v = values.filter(x => x !== null && x !== undefined);
    if (new Set(v).size < 2) return false;
    let down = true, up = true;
    for (let i = 1; i < v.length; i++) {
      if (v[i - 1] < v[i]) down = false;
      if (v[i - 1] > v[i]) up = false;
    }
    return down || up;
  }

  function spec(type, reason, extra) {
    return Object.assign({ type, x: null, y: [], series: null, orientation: null, reason }, extra || {});
  }

  function chooseChart(columns, rows) {
    const n = rows.length;
    if (!columns.length || n === 0) return spec('empty', 'The query returned no rows.');
    const cols = columns.map((_, i) => rows.map(r => r[i]));
    const kinds = columns.map((name, i) => columnKind(name, cols[i]));
    const measures = [], labels = [];
    kinds.forEach((k, i) => (k === 'number' ? measures : labels).push(i));

    if (n === 1) {
      if (measures.length >= 1 && measures.length <= 4 && labels.length <= 2) {
        const what = measures.length === 1 ? 'one number' : measures.length + ' numbers';
        return spec('number', 'The result is a single row with ' + what + ', so it is shown as ' +
          (measures.length === 1 ? 'a number tile.' : 'number tiles.'),
          { x: labels.length ? columns[labels[0]] : null, y: measures.map(i => columns[i]) });
      }
      return spec('table', 'A single row with several text columns reads best as a table.');
    }
    if (!measures.length) return spec('table', 'There is no numeric column to plot, so the rows are shown as a table.');

    if (labels.length === 1) {
      const x = labels[0];
      if (kinds[x] === 'time' && n >= 4) {
        const unit = unitOf(columns[measures[0]]);
        const ys = measures.filter(m => unitOf(columns[m]) === unit).slice(0, MAX_LINES_SAME_UNIT).map(m => columns[m]);
        return spec('line', 'The first column is a time period (' + n + ' points) and there ' +
          (ys.length === 1 ? 'is one numeric measure' : 'are ' + ys.length + ' measures in the same unit') +
          ', so it is drawn as a line chart.', { x: columns[x], y: ys });
      }
      if (n <= MAX_BARS) {
        const ranked = measures.filter(m => monotonic(cols[m]));
        const lead = ranked.length ? ranked[ranked.length - 1] : measures[0];
        let group = measures.filter(m => unitOf(columns[m]) === unitOf(columns[lead])).slice(0, MAX_BAR_GROUP);
        if (!group.includes(lead)) group = [lead];
        const longest = Math.max.apply(null, cols[x].map(v => String(v).length));
        let reason = 'One label column with ' + n + ' values and ';
        if (measures.length === 1) reason += 'one numeric measure, so it is drawn as a bar chart.';
        else if (ranked.length) reason += measures.length + ' measures; the rows are ranked by ' + columns[lead] +
          ', so that is what the bars show. The other columns are in the table view.';
        else reason += measures.length + ' measures; the bars show ' + group.map(m => columns[m]).join(', ') + '.';
        return spec('bar', reason, { x: columns[x], y: group.map(m => columns[m]), orientation: kinds[x] === 'time' ? 'v' : ((ranked.length || n > 7 || longest > 12) ? 'h' : 'v') });
      }
      return spec('table', n + ' rows are too many for a bar chart, so the result is shown as a table.');
    }

    const times = labels.filter(i => kinds[i] === 'time');
    if (labels.length === 2 && times.length === 1) {
      const x = times[0];
      const s = labels[1] === x ? labels[0] : labels[1];
      if (kinds[s] === 'category') {
        const names = Array.from(new Set(cols[s]));
        const periods = Array.from(new Set(cols[x]));
        const unique = new Set(rows.map(r => JSON.stringify([r[x], r[s]]))).size === n;
        if (names.length >= 2 && names.length <= MAX_SERIES && periods.length >= 4 && unique) {
          return spec('line', 'A time period, a category with ' + names.length + ' values and a measure: one line per ' +
            columns[s] + '.', { x: columns[x], y: [columns[measures[0]]], series: columns[s] });
        }
      }
    }
    return spec('table', 'Several label columns: the rows are shown as a table.');
  }

  return { chooseChart, columnKind, unitOf };
});
