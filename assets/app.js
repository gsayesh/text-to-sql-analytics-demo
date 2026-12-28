/* Ask your sales data: page logic. Loads the demo data, runs SQL in a worker (sql.js), picks the chart from
   the result shape and draws it. Which question typed text opens is decided in match.js; the sentence above
   each chart comes from reading.js. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const MAX_ROWS = 2000, TABLE_ROWS = 200, TIMEOUT_MS = 6000;
  const TYPE_LABEL = { line: 'Line chart', bar: 'Bar chart', number: 'Number', table: 'Table', empty: 'No rows' };
  const ICON = {
    ok: '<svg viewBox="0 0 16 16" width="16" height="16" class="ico-ok" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M4.6 8.3l2.2 2.2 4.5-4.8" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warn: '<svg viewBox="0 0 16 16" width="16" height="16" class="ico-warn" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M4.6 6.5h6.8M4.6 9.5h6.8" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
    bad: '<svg viewBox="0 0 16 16" width="16" height="16" class="ico-bad" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
    none: '<svg viewBox="0 0 16 16" width="16" height="16" class="ico-none" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill="currentColor"/><path d="M4.8 8h6.4" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/></svg>',
  };
  const VERDICT = {
    match: { cls: 'ok', short: 'Same result set as the reference' },
    extra_columns: { cls: 'warn', short: 'Right figures, extra columns' },
    mismatch: { cls: 'bad', short: 'Different result' },
    error: { cls: 'bad', short: 'Did not run' },
  };
  /* kind: what the answer card shows (question | preview | custom). mode: what the SQL card holds
     (generated | reference | preview | edited | custom). */
  const state = { demo: null, byId: {}, current: null, origin: null, kind: 'question', mode: 'generated', view: 'chart',
                  result: null, spec: null, source: '', seq: 0, previewSql: '', ranSql: '', failed: false, moved: false };
  const FMT = { full: Charts.full, compact: Charts.compact, timeFull: Charts.timeFull, humanize: Charts.humanize,
                unitOf: ChartRule.unitOf, columnKind: ChartRule.columnKind };

  function el(tag, cls, parent, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    if (parent) parent.appendChild(node);
    return node;
  }
  const count = n => Number(n).toLocaleString('en-US');
  const qnum = id => parseInt(id.slice(1), 10);
  const plural = (n, word) => count(n) + ' ' + word + (n === 1 ? '' : 's');

  /* ---------- SQL: highlighting and the read-only check ---------- */
  const KEYWORDS = new Set(('select from where group by order having limit offset join left right inner outer cross on as with recursive ' +
    'union all distinct case when then else end and or not in is null like between exists desc asc over partition using values ' +
    'filter window rows preceding following current row unbounded except intersect glob').split(' '));
  const TOKEN = /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*')|("(?:[^"]|"")*")|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)(?=(\s*\()?)|([\s\S])/g;
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function highlight(sql) {
    return sql.replace(TOKEN, (m, com, str, qid, num, word, paren) => {
      if (com) return '<span class="tok-com">' + esc(com) + '</span>';
      if (str) return '<span class="tok-str">' + esc(str) + '</span>';
      if (qid) return esc(qid);
      if (num) return '<span class="tok-num">' + num + '</span>';
      if (word) {
        if (KEYWORDS.has(word.toLowerCase())) return '<span class="tok-kw">' + word + '</span>';
        return paren ? '<span class="tok-fn">' + word + '</span>' : word;
      }
      return esc(m);
    });
  }
  function staticError(sql) {
    const bare = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, m => (m[0] === "'" || m[0] === '"') ? m[0] + m[0] : ' ').trim();
    if (!bare) return 'Write a SELECT statement first.';
    if (bare.replace(/[;\s]+$/, '').indexOf(';') !== -1) return 'Only one SQL statement is allowed.';
    const first = /^[A-Za-z]+/.exec(bare);
    if (!first || ['SELECT', 'WITH'].indexOf(first[0].toUpperCase()) === -1) {
      return 'Only read-only queries are allowed: the statement must start with SELECT or WITH.';
    }
    return null;
  }

  /* ---------- the database (sql.js in a worker) ---------- */
  async function fetchBytes(url, total, onProgress) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());
    const reader = res.body.getReader(), chunks = [];
    let got = 0;
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      chunks.push(step.value);
      got += step.value.length;
      onProgress(Math.min(99, Math.round((100 * got) / total)));
    }
    const out = new Uint8Array(got);
    let offset = 0;
    chunks.forEach(c => { out.set(c, offset); offset += c.length; });
    return out;
  }
  const DB = {
    worker: null, bytes: null, ready: false, failed: false, opening: null, waiting: new Map(), seq: 0,
    async load(db) {
      const progress = pct => setDbState('loading', 'Loading database… ' + pct + '%');
      let bytes = null;
      try {
        bytes = await fetchBytes(db.gz, db.gz_bytes, progress);
        if (bytes[0] === 0x1f && bytes[1] === 0x8b) {                 // still gzipped: inflate it here
          if (typeof DecompressionStream === 'undefined') throw new Error('no gzip support');
          const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        }
      } catch (err) {
        bytes = await fetchBytes(db.file, db.bytes, progress);        // plain copy for older browsers
      }
      this.bytes = bytes;
      await this.open();
    },
    open() {
      this.ready = false;
      this.worker = new Worker('assets/worker.js');
      this.worker.onmessage = e => {
        const w = this.waiting.get(e.data.id);
        if (!w) return;
        this.waiting.delete(e.data.id);
        clearTimeout(w.timer);
        if (e.data.type === 'error') w.reject(new Error(e.data.message)); else w.resolve(e.data);
      };
      const copy = this.bytes.slice().buffer;
      this.opening = this.send({ type: 'open', buffer: copy }, [copy], 30000).then(() => { this.ready = true; });
      return this.opening;
    },
    send(msg, transfer, timeout) {
      return new Promise((resolve, reject) => {
        const id = ++this.seq;
        const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error('timeout')); }, timeout);
        this.waiting.set(id, { resolve, reject, timer });
        this.worker.postMessage(Object.assign({ id }, msg), transfer || []);
      });
    },
    async run(sql) {
      await this.opening;
      try {
        return await this.send({ type: 'run', sql, maxRows: MAX_ROWS }, null, TIMEOUT_MS);
      } catch (err) {
        if (err.message !== 'timeout') throw err;
        this.worker.terminate();
        this.open().catch(() => {});
        throw new Error('The query was stopped after ' + TIMEOUT_MS / 1000 + ' seconds because it scans too much. Add a filter or a LIMIT.');
      }
    },
  };
  function setDbState(kind, text, extra) {
    const box = $('dbstate');
    box.className = 'dbstate ' + kind;
    $('dbstate-text').textContent = text;
    if (extra) el('span', 'dbextra', $('dbstate-text'), extra);
  }

  /* ---------- result -> chart ---------- */
  function lineData(result, spec) {
    const ci = name => result.columns.indexOf(name), xi = ci(spec.x);
    const rows = result.rows.slice().sort((a, b) => (a[xi] < b[xi] ? -1 : a[xi] > b[xi] ? 1 : 0));
    if (spec.series) {
      const si = ci(spec.series), yi = ci(spec.y[0]);
      const xs = Array.from(new Set(rows.map(r => r[xi])));
      const names = Array.from(new Set(result.rows.map(r => r[si])));
      const pos = new Map(xs.map((v, i) => [v, i])), idx = new Map(names.map((v, i) => [v, i]));
      const series = names.map(name => ({ name: name === null ? '(none)' : String(name), values: xs.map(() => null) }));
      rows.forEach(r => { series[idx.get(r[si])].values[pos.get(r[xi])] = r[yi]; });
      return { x: xs, series, unit: ChartRule.unitOf(spec.y[0]) };
    }
    return { x: rows.map(r => r[xi]), unit: ChartRule.unitOf(spec.y[0]),
             series: spec.y.map(name => ({ name: Charts.humanize(name), values: rows.map(r => r[ci(name)]) })) };
  }
  function barData(result, spec, kinds) {
    const ci = name => result.columns.indexOf(name), xi = ci(spec.x);
    return { labels: result.rows.map(r => (r[xi] === null ? '(none)' : r[xi])), time: kinds[xi] === 'time',
             unit: ChartRule.unitOf(spec.y[0]), orientation: spec.orientation,
             series: spec.y.map(name => ({ name: Charts.humanize(name), values: result.rows.map(r => r[ci(name)]) })) };
  }
  /* The sentence, the measure label and the caveat that go with the current result. A prepared question brings
     its own; they apply only while the result still has the columns they were written for. */
  function words() {
    const q = state.current, r = state.result;
    const own = q && state.kind === 'question' && state.mode === 'generated' && q.columns.join('|') === r.columns.join('|');
    return {
      line: (own && Reading.render(q.line, r.columns, r.rows, FMT)) || Reading.generic(state.spec, r.columns, r.rows, FMT),
      measure: (own && q.measure) || Reading.caption(state.spec, FMT),
      caveat: q && state.kind === 'question' && q.caveat ? q.caveat : '',
    };
  }
  function render() {
    const result = state.result, spec = state.spec, box = $('result');
    if (!result) return;
    const kinds = result.columns.map((c, i) => ChartRule.columnKind(c, result.rows.map(r => r[i])));
    const units = result.columns.map(ChartRule.unitOf);
    const chartable = spec.type === 'line' || spec.type === 'bar' || spec.type === 'number';
    const toggle = $('view-toggle');
    toggle.hidden = !chartable;
    toggle.firstElementChild.textContent = spec.type === 'number' ? 'Number' : 'Chart';
    Array.from(toggle.children).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
    const view = chartable ? state.view : 'table';
    const text = words(), drawn = view === 'chart' && (spec.type === 'line' || spec.type === 'bar');
    $('reading').textContent = text.line;
    $('reading').hidden = !text.line;
    $('measure').textContent = text.measure;
    $('measure').hidden = !(drawn && text.measure);
    $('caveat').textContent = text.caveat;
    $('caveat').hidden = !text.caveat;
    const label = TYPE_LABEL[spec.type] + (text.measure ? ': ' + text.measure : '') + (text.line ? '. ' + text.line : '');
    if (spec.type === 'empty') {
      box.textContent = '';
      box.classList.remove('viz');
      el('div', 'empty', box, 'The query ran and returned no rows.');
    } else if (view === 'table') {
      Charts.table(box, result.columns, result.rows, kinds, units, TABLE_ROWS);
    } else if (spec.type === 'number') {
      const row = result.rows[0], ci = name => result.columns.indexOf(name);
      Charts.number(box, { caption: spec.x ? String(row[ci(spec.x)]) : '',
                           tiles: spec.y.map(name => ({ name, value: row[ci(name)], unit: ChartRule.unitOf(name) })) });
    } else if (spec.type === 'line') {
      Charts.line(box, Object.assign(lineData(result, spec), { label }));
    } else {
      Charts.bar(box, Object.assign(barData(result, spec, kinds), { label }));
    }
  }
  function show(result, source) {
    state.result = result;
    state.spec = ChartRule.chooseChart(result.columns, result.rows);
    state.source = source;
    $('meta-type').textContent = TYPE_LABEL[state.spec.type];
    $('meta-rows').textContent = plural(result.rows.length, 'row') + (result.truncated ? ' (first ' + count(MAX_ROWS) + ')' : '');
    $('meta-time').textContent = source === 'live' ? 'ran in your browser in ' + Math.max(1, Math.round(result.ms)) + ' ms' : (DB.failed ? 'saved result' : 'saved result · database loading');
    $('why').textContent = 'Why this view: ' + state.spec.reason;
    render();
  }
  function fadeIn() {                                   // a visible answer to "Ask", even when nothing changed
    const card = $('answer');
    card.classList.remove('fresh');
    void card.offsetWidth;
    card.classList.add('fresh');
  }
  function undim() { $('bench').classList.remove('dim'); }

  /* ---------- editor and running ---------- */
  function paint() { $('editor-paint').innerHTML = highlight($('editor-input').value) + '\n'; }
  function setEditor(sql) { $('editor-input').value = sql; paint(); }
  function showError(message, fromDatabase) {
    const box = $('sql-error');
    box.textContent = message;
    if (fromDatabase) el('small', '', box, 'In the pipeline this message goes back to the model, which gets up to ' + state.demo.meta.max_repairs + ' tries to repair its query.');
    box.hidden = false;
  }
  function modeFor(text) {
    const q = state.current;
    if (state.kind === 'question' && q) return text === q.sql ? 'generated' : (q.gold_sql && text === q.gold_sql ? 'reference' : 'edited');
    if (state.kind === 'preview') return text === state.previewSql ? 'preview' : 'edited';
    return text === state.ranSql ? 'custom' : 'edited';
  }
  function setHash(id) {
    const want = id ? '#' + id : '';
    if (location.hash !== want) history.replaceState(null, '', id ? want : location.pathname + location.search);
  }
  /* An edited query ran: the card no longer answers the question it started from, so it must not carry its name. */
  function becomeCustom(text) {
    state.origin = state.current || state.origin;
    state.current = null; state.kind = 'custom'; state.mode = 'custom'; state.view = 'chart'; state.ranSql = text;
    $('answer-kicker').textContent = 'Your query';
    $('answer-title').textContent = 'Result of your query';
    $('closest').hidden = true;
    $('ask-notice').hidden = true;
    $('ask-input').value = '';
    setHash('');
    updateMarks();
  }
  async function run(fromUser) {
    const text = $('editor-input').value, sql = text.trim().replace(/[;\s]+$/, '');
    $('sql-error').hidden = true;
    const problem = staticError(sql);
    if (problem) { showError(problem); return; }
    if (!DB.bytes) {
      if (fromUser) showError(DB.failed ? 'The database did not load, so queries cannot run. Reload the page to try again.'
                                        : 'The database is still loading. Try again in a moment.');
      return;
    }
    const seq = ++state.seq, edited = state.mode === 'edited';
    let failed = false;
    if (fromUser) undim();
    $('result').classList.add('stale');
    $('btn-run').disabled = true;
    try {
      const res = await DB.run(sql);
      if (seq === state.seq) {
        state.failed = false;
        if (edited && $('editor-input').value === text) becomeCustom(text);
        show(res, 'live');
        if (edited) fadeIn();
      }
    } catch (err) {
      if (seq === state.seq) {
        failed = true;
        state.failed = edited;
        const message = String(err.message || err);
        if (/readonly|read-only|attempt to write/i.test(message)) showError('Only read-only queries are allowed.');
        else if (/^The query was stopped/.test(message)) showError(message);
        else showError('SQLite: ' + message, true);
      }
    } finally {
      if (seq === state.seq) {
        $('result').classList.toggle('stale', failed);
        $('btn-run').disabled = false;
        updateSqlMeta();
      }
    }
  }
  function updateSqlMeta() {
    const q = state.current, mode = state.mode;
    $('sql-kicker').textContent = { generated: 'Generated SQL', reference: 'Reference SQL', preview: 'Table preview', edited: 'Your SQL', custom: 'Your SQL' }[mode];
    let text = '';
    if (mode === 'generated' && q) text = q.tries === 1 ? 'Written by the model. It ran on the first try.' : 'Written by the model. It ran on try ' + q.tries + ', after a repair.';
    else if (mode === 'reference') text = 'The reference query this question is scored against.';
    else if (mode === 'preview') text = 'The first rows of the table. Edit it and run anything you like.';
    else if (mode === 'custom') text = 'Ran your edited query.';
    else if (mode === 'edited') text = state.failed ? 'Your edited query did not run. Fix it and run again.' : 'Edited. Run it to see the new result.';
    $('sql-state').textContent = text;
    const back = q || state.origin;
    $('btn-reference').hidden = !(q && q.gold_sql && mode !== 'reference');
    $('btn-reset').hidden = !(back && mode !== 'generated');
    $('btn-reset').textContent = mode === 'reference' ? 'Generated SQL' : (q ? 'Reset' : 'Back to question ' + (back ? qnum(back.id) : ''));
    const verdict = $('verdict'), attempts = $('attempts');
    verdict.hidden = attempts.hidden = true;
    if (!q || mode !== 'generated') return;
    verdict.textContent = '';
    const body = document.createElement('div');
    if (!q.scored) {
      verdict.className = 'verdict none';
      verdict.innerHTML = ICON.none;
      el('strong', '', body, 'Not scored. ');
      body.appendChild(document.createTextNode('This question has no reference query, so nothing checks the result. The SQL is the model’s output: read it before you trust the answer.'));
    } else {
      const v = VERDICT[q.verdict];
      verdict.className = 'verdict ' + v.cls;
      verdict.innerHTML = ICON[v.cls];
      el('strong', '', body, q.verdict === 'match' ? 'Same result set as the reference query.' : v.short + '. ');
      if (q.verdict !== 'match') {
        body.appendChild(document.createTextNode((q.note || q.detail) + ' '));
        const link = el('a', '', body, 'See the comparison');
        link.href = '#fail-' + q.id;
      }
    }
    verdict.appendChild(body);
    verdict.hidden = false;
    const earlier = (q.attempts || []).filter(a => !a.ok || a.note);
    if (earlier.length) {
      attempts.textContent = '';
      el('summary', '', attempts, earlier.length === 1 ? 'Show the first attempt' : 'Show the earlier attempts');
      earlier.forEach((a, i) => {
        el('p', '', attempts, 'Try ' + (i + 1) + ': ' + (a.ok ? 'ran but returned no rows, so it was sent back once.' : 'failed with “' + a.error + '”. The error went back to the model.'));
        el('pre', '', attempts).innerHTML = highlight(a.sql);
      });
      attempts.hidden = false;
    }
  }
  function updateMarks() {
    const id = state.current ? state.current.id : '';
    document.querySelectorAll('.chip[data-id]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.id === id)));
    document.querySelectorAll('.cell').forEach(c => c.classList.toggle('current', c.dataset.id === id));
  }
  /* opts: typed = the text that led here when it is not the question itself; keepHash; scroll */
  function selectQuestion(id, opts) {
    const q = state.byId[id];
    if (!q) return;
    opts = opts || {};
    state.current = q; state.origin = q; state.kind = 'question'; state.mode = 'generated'; state.view = 'chart'; state.failed = false;
    undim();
    $('ask-input').value = opts.typed || q.question;
    $('ask-notice').hidden = true;
    $('closest').hidden = !opts.typed;
    $('answer-kicker').textContent = 'Question ' + qnum(id) + ' of ' + state.demo.questions.length + ' · ' + q.group + (q.scored ? '' : ' · not scored');
    $('answer-title').textContent = q.question;
    $('sql-error').hidden = true;
    setEditor(q.sql);
    updateSqlMeta();
    updateMarks();
    if (!opts.keepHash) setHash(id);
    show({ columns: q.columns, rows: q.rows, truncated: false }, 'saved');
    fadeIn();
    if (DB.bytes) run(false);
    if (opts.scroll) $('ask').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function preview(table) {
    state.current = null; state.origin = null; state.kind = 'preview'; state.mode = 'preview'; state.view = 'table'; state.failed = false;
    state.previewSql = 'SELECT *\nFROM ' + table + '\nLIMIT 20';
    undim();
    $('answer-kicker').textContent = 'Table preview';
    $('answer-title').textContent = 'First 20 rows of ' + table;
    $('ask-input').value = '';
    $('ask-notice').hidden = true;
    $('closest').hidden = true;
    setEditor(state.previewSql);
    updateSqlMeta();
    updateMarks();
    setHash('');
    run(true);
    $('answer').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- asking: suggestions, and what typed text opens (match.js) ---------- */
  function closeList() { $('ask-list').hidden = true; $('ask-input').setAttribute('aria-expanded', 'false'); }
  function openList(text) {
    const list = $('ask-list'), all = state.demo.questions;
    list.textContent = '';
    const typed = text.trim();
    const browsing = !typed || (state.current && typed === state.current.question);
    const add = q => {
      const item = el('button', 'ask-item', list);
      item.type = 'button';
      item.setAttribute('role', 'option');
      item.dataset.id = q.id;
      el('span', '', item, q.question);
      el('small', '', item, TYPE_LABEL[q.chart.type] + (q.scored ? '' : ' · not scored'));
    };
    if (browsing) {
      Object.keys(state.demo.meta.groups).forEach(group => {
        el('div', 'ask-group', list, state.demo.meta.groups[group]);
        all.filter(q => q.group === group).forEach(add);
      });
    } else {
      const found = Match.rank(typed, all).slice(0, 8);
      if (found.length) { el('div', 'ask-group', list, 'Closest prepared questions'); found.forEach(r => add(state.byId[r.id])); }
      else el('div', 'ask-empty', list, 'No prepared question is close to that. Clear the box to browse all ' + all.length + '.');
    }
    list.hidden = false;
    $('ask-input').setAttribute('aria-expanded', 'true');
  }
  function refuse(kind, ids) {
    const box = $('ask-notice'), n = state.demo.questions.length;
    box.textContent = '';
    if (kind === 'several') {
      el('strong', '', box, 'More than one prepared question fits that. ');
      box.appendChild(document.createTextNode('Pick the one you meant:'));
    } else {
      el('strong', '', box, 'This demo has ' + n + ' prepared questions and yours is not one of them. ');
      box.appendChild(document.createTextNode('New ones need a live model, which this public page does not call. ' +
        (ids.length ? 'The closest prepared questions:' : 'Open the box to browse them, or edit the SQL and run anything.')));
    }
    const list = el('div', 'notice-list', box);
    ids.slice(0, 4).forEach(id => {
      const b = el('button', '', list, state.byId[id].question);
      b.type = 'button';
      b.addEventListener('click', () => selectQuestion(id));
    });
    box.hidden = false;
    $('closest').hidden = true;
    $('bench').classList.add('dim');                    // the answer below belongs to an earlier question
  }
  function submitAsk() {
    const text = $('ask-input').value.trim();
    if (!text) { openList(''); return; }
    closeList();
    const found = Match.decide(text, state.demo.questions, state.demo.meta.featured);
    if (found.kind === 'open') selectQuestion(found.id, found.how === 'closest' ? { typed: text } : null);
    else refuse(found.kind, found.ids);
  }

  /* ---------- static panels ---------- */
  function renderHero() {
    const meta = state.demo.meta, a = state.demo.accuracy, n = state.demo.questions.length;
    document.querySelectorAll('[data-n="all"]').forEach(node => { node.textContent = n; });
    document.querySelectorAll('[data-n="scored"]').forEach(node => { node.textContent = a.total; });
    document.querySelectorAll('[data-n="match"]').forEach(node => { node.textContent = a.match; });
    document.querySelectorAll('[data-n="today"]').forEach(node => { node.textContent = meta.today; });
    document.querySelectorAll('[data-n="last-quarter"]').forEach(node => { node.textContent = meta.last_quarter; });
    document.querySelectorAll('[data-n="rules"]').forEach(node => { node.textContent = state.demo.schema.notes.length; });
  }
  function renderChips() {
    const box = $('chips');
    state.demo.meta.featured.forEach(f => {
      const chip = el('button', 'chip', box, f.label);
      chip.type = 'button';
      chip.dataset.id = f.id;
      chip.title = state.byId[f.id].question;
      chip.setAttribute('aria-pressed', 'false');
      chip.addEventListener('click', () => selectQuestion(f.id));
    });
    const more = el('button', 'chip chip-more', box, 'All ' + state.demo.questions.length + ' questions');
    more.type = 'button';
    more.addEventListener('click', ev => { ev.stopPropagation(); $('ask-input').focus(); openList(''); });
  }
  function sampleText(col) {
    const bits = [];
    if (col.fk) bits.push('→ ' + col.fk);
    if (col.values) bits.push(col.values.join(' · '));
    else if (col.samples) bits.push(col.samples.join(', ') + ', …');
    else if (col.range && col.range[0] !== null) bits.push(typeof col.range[0] === 'string' ? col.range[0] + ' → ' + col.range[1] : count(col.range[0]) + ' – ' + count(col.range[1]));
    if (col.nulls) bits.push(count(col.nulls) + ' NULL');
    return bits.join(' · ');
  }
  function renderSchema() {
    const schema = state.demo.schema, meta = state.demo.meta;
    $('schema-lede').textContent = schema.tables.length + ' tables, ' + count(meta.db.counts.order_lines) + ' order lines on ' + count(meta.db.counts.orders) +
      ' orders from ' + schema.date_min + ' to ' + schema.date_max + ', in one ' + (meta.db.bytes / 1e6).toFixed(1) + ' MB SQLite file. ' +
      'The model is given exactly this: tables, keys, the note on each column, sample values and where the NULLs are.';
    const box = $('tables'), small = window.matchMedia('(max-width: 720px)').matches;
    schema.tables.forEach(t => {
      const card = el('details', 'card tcard', box);
      card.open = !small;
      const head = el('summary', '', card);
      if (!small) head.addEventListener('click', ev => { if (!ev.target.closest('button')) ev.preventDefault(); });
      el('h3', '', head, t.name);
      el('span', 'rows', head, count(t.rows) + ' rows');
      const btn = el('button', 'btn btn-ghost', head, 'Preview');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Preview rows of ' + t.name);
      btn.addEventListener('click', ev => { ev.preventDefault(); preview(t.name); });
      el('p', 'tdesc', card, t.description);
      const ul = el('ul', 'cols', card);
      t.columns.forEach(c => {
        const li = el('li', '', ul);
        const name = el('span', 'cname', li, c.name);
        if (c.pk) el('span', 'ckey', name, 'PK');
        else if (c.fk) el('span', 'ckey', name, 'FK');
        const sample = el('span', 'csample', li);
        el('span', 'ctype', sample, (c.type || '').toLowerCase().replace('integer', 'int'));
        sample.appendChild(document.createTextNode(sampleText(c)));
        sample.title = sampleText(c);
        if (c.description) el('span', 'cdesc', li, c.description);
      });
    });
    schema.notes.forEach(n => el('li', '', $('rules-list'), n));
  }
  function codeBlock(parent, title, sql, shape) {
    const box = el('div', '', parent);
    el('h5', '', box, title);
    el('pre', 'code', box).innerHTML = highlight(sql);
    el('p', '', box, shape);
  }
  function renderAccuracy() {
    const a = state.demo.accuracy, meta = state.demo.meta, c = meta.counts;
    const qs = state.demo.questions.filter(q => q.scored);
    const score = $('acc-score');
    el('p', 'kicker', score, 'Execution accuracy · ' + a.total + ' scored questions');
    const fig = el('div', 'acc-figure', score);
    el('b', '', fig, String(a.match));
    el('span', '', fig, '/ ' + a.total);
    el('p', 'acc-label', score, a.execution_accuracy_pct.toFixed(1) + '% return the same result set as the reference query');
    const stats = el('ul', 'acc-stats', score);
    const stat = (icon, text) => { const li = el('li', '', stats); li.innerHTML = icon; el('span', '', li, text); };
    if (a.extra_columns) stat(ICON.warn, a.extra_columns + (a.extra_columns === 1 ? ' returns' : ' return') + ' the right figures plus extra columns. Counted as a miss.');
    if (a.mismatch) stat(ICON.bad, a.mismatch + (a.mismatch === 1 ? ' returns' : ' return') + ' a different result.');
    if (a.error) stat(ICON.bad, a.error + ' did not run, even after two repair tries.');
    stat(ICON.ok, a.first_try + ' of ' + a.total + ' queries ran on the first try' + (a.repaired ? '; ' + a.repaired + ' needed a repair.' : '. No repair was needed in this run.'));
    stat(ICON.none, c.unscored + ' more prepared questions are not scored: they have no reference query and are not in this figure.');

    $('acc-grid-title').textContent = 'The ' + a.total + ' scored questions · select one to open it above';
    const grid = $('acc-grid');
    qs.forEach(q => {
      const v = VERDICT[q.verdict];
      const cell = el('button', 'cell ' + v.cls, grid);
      cell.type = 'button';
      cell.dataset.id = q.id;
      cell.innerHTML = ICON[v.cls];
      el('span', '', cell, String(qnum(q.id)));
      cell.title = q.question + ' (' + v.short + ')';
      cell.setAttribute('aria-label', 'Question ' + qnum(q.id) + ': ' + q.question + '. ' + v.short + '.');
      cell.addEventListener('click', () => selectQuestion(q.id, { scroll: true }));
    });
    [['ok', 'Same result set'], ['warn', 'Right figures, extra columns'], ['bad', 'Different result']].forEach(pair => {
      const li = el('li', '', $('acc-legend'));
      li.innerHTML = ICON[pair[0]];
      el('span', '', li, pair[1]);
    });

    const later = c.unscored_repaired || c.unscored_failed
      ? c.unscored_first_try + ' of them ran on the first try' + (c.unscored_repaired ? ', ' + c.unscored_repaired + ' after a repair' : '') +
        (c.unscored_failed ? ', ' + c.unscored_failed + ' did not run' : '') + '.'
      : 'All ' + c.unscored + ' ran on the first try.';
    [
      'The ' + a.total + ' questions were fixed first: trends, rankings, single figures and lists a sales manager would ask for.',
      'For each question the pipeline built its prompt (the live schema with sample values, ' + state.demo.schema.notes.length + ' business rules, ' +
        meta.fewshots + ' worked examples, none of them one of the ' + a.total + ' questions) and ' + meta.model_label + ' wrote the SQL from that prompt alone, without access to the database. ' +
        'The ' + a.total + ' replies were collected in one batch and saved; this page replays them. The SQL shown is that output, unedited apart from line breaks in long lines.',
      'Each query was validated by running it read-only. A database error goes back to the model for at most ' + meta.max_repairs + ' repair tries. ' +
        a.first_try + ' of ' + a.total + ' ran on the first try.',
      'Every question also has a reference query, written to the same conventions the prompt states (rounding, column order, how to rank).',
      'Both queries run on the same database and the results are compared as sets of rows: row order, column order and column names are ignored, numbers are compared at the coarser precision of the two (a decimal value counts as at least one decimal).',
      'Execution accuracy = questions whose generated SQL returns the same result set ÷ ' + a.total + ' = ' + a.execution_accuracy_pct.toFixed(1) + '%. ' +
        'A result with extra columns counts as a miss. Every difference is listed below, and every query on this page can be re-run in the editor.',
      c.unscored + ' more questions were added afterwards so that more everyday wording finds an answer. They went through the same steps with the same model, ' +
        'but nobody wrote a reference query for them, so they are marked “not scored” and are not part of the ' + a.match + ' of ' + a.total + '. ' + later,
      'What was not tested: the code can call the Anthropic and OpenAI APIs directly, but those two adapters have only been run against a local stand-in server, not against the live services.',
      'The sentence above each chart is not model output. It is a template written for each prepared question and filled in from the rows the query returns in your browser; your own queries get a plain reading of their highest and lowest rows.',
    ].forEach(text => el('li', '', $('acc-method'), text));

    const misses = qs.filter(q => q.verdict !== 'match');
    $('fail-title').textContent = misses.length ? 'The ' + misses.length + (misses.length === 1 ? ' question' : ' questions') + ' it did not get exactly right' : 'No differences in this run';
    const fails = $('fails');
    misses.forEach(q => {
      const v = VERDICT[q.verdict];
      const card = el('article', 'card fail', fails);
      card.id = 'fail-' + q.id;
      const head = el('div', 'fail-head', card);
      const tag = el('span', 'tag ' + v.cls, head);
      tag.innerHTML = ICON[v.cls];
      el('span', '', tag, v.short);
      el('span', 'kicker', head, 'Question ' + qnum(q.id) + ' · ' + q.group);
      el('h4', '', card, q.question);
      if (q.note) el('p', 'fail-note', card, q.note);
      el('p', 'fail-detail', card, 'Comparison script: ' + q.detail);
      const code = el('div', 'fail-code', card);
      codeBlock(code, 'Generated', q.sql, q.ok ? 'Returns ' + plural(q.row_count, 'row') + ': ' + q.columns.join(', ') : 'Did not run: ' + q.error);
      codeBlock(code, 'Reference', q.gold_sql, 'Returns ' + plural(q.gold_row_count, 'row') + ': ' + q.gold_columns.join(', '));
      const open = el('button', 'btn btn-ghost', card, 'Open this question');
      open.type = 'button';
      open.addEventListener('click', () => selectQuestion(q.id, { scroll: true }));
    });
  }

  /* ---------- wiring ---------- */
  function wire() {
    const input = $('ask-input'), list = $('ask-list'), editor = $('editor-input');
    $('ask-form').addEventListener('submit', ev => { ev.preventDefault(); submitAsk(); });
    input.addEventListener('focus', () => { input.select(); openList(input.value); });
    input.addEventListener('input', () => openList(input.value));
    input.addEventListener('keydown', ev => {
      const items = Array.from(list.querySelectorAll('.ask-item'));
      const at = items.findIndex(i => i.classList.contains('active'));
      if (ev.key === 'Escape') { closeList(); return; }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        if (list.hidden) { openList(input.value); return; }
        ev.preventDefault();
        if (!items.length) return;
        const next = (at + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach(i => i.classList.remove('active'));
        items[next].classList.add('active');
        items[next].scrollIntoView({ block: 'nearest' });
      } else if (ev.key === 'Enter' && at >= 0 && !list.hidden) {
        ev.preventDefault();
        closeList();
        selectQuestion(items[at].dataset.id);
        input.blur();
      }
    });
    list.addEventListener('click', ev => {
      const item = ev.target.closest('.ask-item');
      if (item) { closeList(); selectQuestion(item.dataset.id); }
    });
    document.addEventListener('click', ev => { if (!ev.target.closest('#ask-form')) closeList(); });

    editor.addEventListener('input', () => {
      paint();
      undim();
      state.mode = modeFor(editor.value);
      state.failed = false;
      updateSqlMeta();
    });
    editor.addEventListener('keydown', ev => { if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); run(true); } });
    $('btn-run').addEventListener('click', () => run(true));
    $('btn-reset').addEventListener('click', () => { const q = state.current || state.origin; if (q) selectQuestion(q.id); });
    $('btn-reference').addEventListener('click', () => {
      if (!state.current) return;
      state.mode = 'reference';
      setEditor(state.current.gold_sql);
      updateSqlMeta();
      run(true);
    });
    $('view-toggle').addEventListener('click', ev => {
      const b = ev.target.closest('button[data-view]');
      if (b) { state.view = b.dataset.view; render(); }
    });
    let width = 0, timer = 0;
    new ResizeObserver(entries => {
      const w = Math.round(entries[0].contentRect.width);
      if (w === width) return;
      width = w;
      clearTimeout(timer);
      timer = setTimeout(render, 80);
    }).observe($('result'));
    window.addEventListener('hashchange', () => {
      const id = location.hash.slice(1);
      if (state.byId[id] && (!state.current || state.current.id !== id)) selectQuestion(id);
    });
    ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(name =>
      window.addEventListener(name, () => { state.moved = true; }, { passive: true, once: true }));
  }
  /* A link to a section (#accuracy, #schema, #fail-q20) lands before the panels above it exist, so go there
     again once they do; and never swap that hash for a question's. */
  function toSection(id) {
    const target = id && !state.byId[id] ? document.getElementById(id) : null;
    if (target && !state.moved) target.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  async function init() {
    const demo = await (await fetch('data/demo.json')).json();
    state.demo = demo;
    demo.questions.forEach(q => { state.byId[q.id] = q; });
    Charts.setCurrency(demo.meta.currency);
    wire();
    renderHero();
    renderChips();
    renderSchema();
    renderAccuracy();
    const hash = location.hash.slice(1);
    selectQuestion(state.byId[hash] ? hash : demo.meta.featured[0].id, { keepHash: true });
    toSection(hash);
    try {
      await DB.load(demo.meta.db);
      setDbState('ready', 'Database ready', ' · ' + count(demo.meta.db.counts.order_lines) + ' order lines in your browser');
      await run(false);
    } catch (err) {
      DB.failed = true;
      setDbState('failed', 'Database did not load', ' · showing saved results');
      if ($('meta-time').textContent.indexOf('saved result') === 0) $('meta-time').textContent = 'saved result';
    }
    toSection(hash);
  }
  init().catch(() => { $('answer-title').textContent = 'The demo data could not be loaded.'; });
})();
