/* Which prepared question, if any, does typed text open? The page holds a fixed set of questions, so the rule is
   strict: it never opens a different question without saying so.
     exact    the typed text is a prepared question (case and punctuation ignored), or the label of a suggestion
     closest  every word that carries meaning is in exactly one prepared question, so the person only left
              something out; the page opens it and labels it "closest prepared question"
     several  more than one prepared question contains every typed word: the page lists them
     none     a typed word (a number, a year, this/last, top/bottom ...) is in no prepared question that has the
              rest: nothing opens, the closest ones are listed
   Two things are kept besides the words themselves: what is being counted ("how many orders" is not "how many
   customers") and what the answer is split by ("by region" is not "for the South region"). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Match = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Only words without meaning of their own. "last", "this", "each", "top", "most", "not" ... stay in.
  const STOP = new Set(('the a an of in on for to by and or was were is are be been what which who whom whose how did do does ' +
    'our we us me my i you show list give tell with their its that it at as from have has had there please can could ' +
    'would will get got many much when').split(' '));
  const NUMBER = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
                   ten: '10', eleven: '11', twelve: '12' };
  const EACH = { monthly: 'month', quarterly: 'quarter', yearly: 'year', annual: 'year', annually: 'year', daily: 'day',
                 weekly: 'week' };
  const MIN_COVER = 0.5;        // "left something out" stops being true below half of the question's words
  const NOT_THE_NOUN = new Set(['new', 'different', 'distinct', 'unique', 'total', 'active']);    // "how many NEW customers"
  const PERIOD = new Set(['last', 'this', 'next', 'each']);                                       // ends a "by ..." phrase

  const normal = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const stem = w => w.replace(/ies$/, 'y').replace(/(es|s|ed|ing)$/, '');
  function tokens(text) {
    const out = [], words = normal(text).split(' ');
    let counting = false, by = 0;      // right after "how many" / within two words after "by"
    words.forEach((w, i) => {
      if (!w) return;
      if ((w === 'many' || w === 'much') && words[i - 1] === 'how') { counting = true; return; }
      if (w === 'by') { by = 2; return; }
      if (STOP.has(w)) { counting = false; by = 0; return; }
      let word = null;
      if (NUMBER[w]) out.push(NUMBER[w]);
      else if (EACH[w]) out.push('each', EACH[w]);
      else if (w === 'per' || w === 'every') out.push('each');
      else if (/^\d+$/.test(w)) out.push(w);
      else if (w.length > 1) { word = stem(w); out.push(word); }
      if (!word || PERIOD.has(w)) { counting = false; by = 0; return; }
      if (by) { out.push('by:' + word); by--; }
      if (counting && !NOT_THE_NOUN.has(w)) { out.push('count:' + word); counting = false; }
    });
    return out;
  }
  const count = list => { const m = new Map(); list.forEach(t => m.set(t, (m.get(t) || 0) + 1)); return m; };
  const plain = map => Array.from(map.keys()).filter(t => t.indexOf(':') < 0).length;     // words only, for the share covered

  /* Loose ranking, used only to suggest questions the person then picks. */
  function rank(text, questions) {
    const want = new Set(tokens(text));
    if (!want.size) return [];
    return questions.map(q => {
      const have = new Set(tokens(q.question));
      let hit = 0;
      want.forEach(w => { if (have.has(w)) hit++; });
      const union = new Set([...want, ...have]).size;
      return { id: q.id, score: 0.7 * (hit / want.size) + 0.3 * (hit / union) };
    }).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
  }

  function decide(text, questions, labels) {
    const typed = normal(text);
    if (!typed) return { kind: 'empty' };
    const exact = questions.find(q => normal(q.question) === typed);
    if (exact) return { kind: 'open', id: exact.id, how: 'exact' };
    const label = (labels || []).find(l => normal(l.label) === typed);
    if (label) return { kind: 'open', id: label.id, how: 'label' };

    const want = count(tokens(text));
    const fits = [];
    if (want.size) {
      questions.forEach(q => {
        const have = count(tokens(q.question));
        for (const [w, n] of want) if ((have.get(w) || 0) < n) return;      // a word typed twice must be there twice ("2026 and 2026")
        const cover = plain(want) / plain(have);
        if (cover >= MIN_COVER) fits.push({ id: q.id, cover });
      });
    }
    const whole = fits.filter(f => f.cover === 1);
    if (whole.length === 1) return { kind: 'open', id: whole[0].id, how: 'closest' };
    if (fits.length === 1) return { kind: 'open', id: fits[0].id, how: 'closest' };
    if (fits.length > 1) return { kind: 'several', ids: fits.sort((a, b) => b.cover - a.cover).map(f => f.id) };
    return { kind: 'none', ids: rank(text, questions).slice(0, 3).map(r => r.id) };
  }

  return { decide, rank, tokens, normal };
});
