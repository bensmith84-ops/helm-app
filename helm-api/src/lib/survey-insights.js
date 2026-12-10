// Customer surveys on a review card (plm_review_products.surveys): the summary the
// browser builds from a survey export (app/lib/surveyParse.js). Only aggregates
// and scrubbed quotes are stored; this re-checks the shape and size, strips
// anything that still looks like an email or phone number, and turns surveys into
// text for the read-out, the category scan and the copilot.
const crypto = require('crypto');

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /(?:\+?\d[\s().-]?){9,}\d/g;
const txt = (v, k) => String(v == null ? '' : v).replace(EMAIL, '[email]').replace(PHONE, '[number]').replace(/\s+/g, ' ').trim().slice(0, k);
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100) / 100);
const int = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0);
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
const TYPES = ['single', 'multi', 'matrix', 'nps', 'scale', 'text'];

const option = (o) => ({ label: txt(o?.label, 160), count: int(o?.count), share: num(o?.share) });
const stats = (x) => Object.fromEntries(['mean', 'top2', 'bottom2', 'yes'].filter((k) => num(x?.[k]) != null).map((k) => [k, num(x[k])]));

function normalize(data, { product_name } = {}) {
  const d = data && typeof data === 'object' ? data : null;
  if (!d || !Array.isArray(d.questions) || !d.questions.length) { const e = new Error('That survey has no questions.'); e.status = 400; throw e; }
  const questions = d.questions.slice(0, 80).map((q) => {
    const type = TYPES.includes(q?.type) ? q.type : 'single';
    const out = { q: txt(q?.q, 300), type, answered: int(q?.answered) };
    if (type === 'text') out.quotes = (Array.isArray(q.quotes) ? q.quotes : []).slice(0, 150).map((t) => txt(t, 400)).filter(Boolean);
    else if (type === 'matrix') out.rows = (Array.isArray(q.rows) ? q.rows : []).slice(0, 40).map((r) => ({ row: txt(r?.row, 200), answered: int(r?.answered), options: (r?.options || []).slice(0, 15).map(option), ...stats(r) }));
    else if (type === 'nps' || type === 'scale') {
      Object.assign(out, stats(q), { min: num(q.min), max: num(q.max), dist: Object.fromEntries(Object.entries(q.dist || {}).slice(0, 101).map(([k, v]) => [String(num(k)), int(v)])) });
      if (type === 'nps') Object.assign(out, { nps: num(q.nps), promoters: num(q.promoters), passives: num(q.passives), detractors: num(q.detractors) });
    } else {
      out.options = (Array.isArray(q.options) ? q.options : []).slice(0, 30).map(option);
      Object.assign(out, stats(q));
      if (Array.isArray(q.screened_out) && q.screened_out.length) out.screened_out = q.screened_out.slice(0, 10).map((x) => txt(x, 160));
      if (Array.isArray(q.other) && q.other.length) out.other = q.other.slice(0, 60).map((t) => txt(t, 400)).filter(Boolean);
    }
    return out;
  }).filter((q) => q.q);
  const h = d.headline || {};
  const s = {
    title: txt(d.title, 140) || 'Customer survey', source: txt(d.source, 30) || 'export', file: txt(d.file, 200) || null,
    fielded_from: day(d.fielded_from), fielded_to: day(d.fielded_to),
    respondents: int(d.respondents), excluded_low_quality: int(d.excluded_low_quality), qualified: int(d.qualified), completed: int(d.completed),
    headline: Object.fromEntries(['satisfied', 'repurchase', 'nps', 'nps_n', 'better_than_previous', 'worse_than_previous'].map((k) => [k, num(h[k])])),
    questions, product: txt(product_name, 160) || null, note: txt(d.note, 600) || null,
  };
  s.id = txt(d.id, 40) || crypto.createHash('sha1').update([s.title, s.file, s.fielded_from, s.fielded_to, s.respondents].join('|')).digest('hex').slice(0, 16);
  return s;
}

const p = (v) => (v == null ? '–' : `${Math.round(v)}%`);
const screens = (s) => s.questions.filter((q) => q.screened_out?.length).map((q) => `only people who did not answer ${q.screened_out.map((x) => `"${x}"`).join(' or ')} to "${q.q}" went on`);

// Rated aspects (matrix rows with a top-2 box) and problems asked about (yes/no rows).
function aspects(s) {
  const rated = []; const issues = [];
  for (const q of s.questions) if (q.type === 'matrix') for (const r of q.rows || []) { if (r.yes != null) issues.push({ issue: r.row, yes: r.yes, n: r.answered }); else if (r.top2 != null) rated.push({ aspect: r.row, top2: r.top2, bottom2: r.bottom2, mean: r.mean, n: r.answered }); }
  return { rated: rated.sort((a, b) => a.top2 - b.top2), issues: issues.sort((a, b) => b.yes - a.yes) };
}

// For the AI read-out of one card.
function promptBlock(surveys) {
  const list = Array.isArray(surveys) ? surveys : [];
  if (!list.length) return '';
  return list.map((s) => {
    const { rated, issues } = aspects(s); const h = s.headline || {};
    const lines = [
      `Customer survey "${s.title}"${s.fielded_from ? ` (${s.fielded_from} to ${s.fielded_to})` : ''}: ${s.respondents} responded, ${s.completed} completed${s.excluded_low_quality ? `, ${s.excluded_low_quality} low-quality responses left out` : ''}. These are customers who were asked, not self-selected reviewers; small bases are directional.`,
      ...screens(s).map((x) => `Screener: ${x}, so the completed answers come only from that group.`),
      `Headline: ${p(h.satisfied)} satisfied overall, ${p(h.repurchase)} likely to repurchase${h.nps != null ? `, NPS ${h.nps} (n=${h.nps_n})` : ''}${h.better_than_previous != null ? `, ${p(h.better_than_previous)} better than their previous product and ${p(h.worse_than_previous)} worse` : ''}.`,
      rated.length ? `Satisfaction by aspect (top-2 box, weakest first): ${rated.map((a) => `${a.aspect} ${p(a.top2)}${a.bottom2 ? ` (${p(a.bottom2)} dissatisfied)` : ''}`).join('; ')}.` : '',
      issues.length ? `Problems customers reported (share saying yes): ${issues.map((i) => `${i.issue} ${p(i.yes)}`).join('; ')}.` : '',
      ...s.questions.filter((q) => (q.type === 'single' || q.type === 'multi') && q.options?.length && !/overall.*satisf|re-?purchase|recommend/i.test(q.q)).map((q) => `"${q.q}" (n=${q.answered}${q.type === 'multi' ? ', pick any' : ''}): ${q.options.map((o) => `${o.label} ${p(o.share)}`).join(', ')}.`),
      ...s.questions.filter((q) => q.type === 'matrix' && q.rows?.every((r) => r.yes == null && r.top2 == null)).map((q) => `"${q.q}" (n=${q.answered}): ${q.rows.map((r) => `${r.row}: ${r.options.filter((o) => o.count).map((o) => `${o.label} ${p(o.share)}`).join(', ')}`).join(' | ')}.`),
      ...s.questions.filter((q) => q.type === 'text' && q.quotes?.length).map((q) => `Open answers to "${q.q}":\n${q.quotes.slice(0, 40).map((t) => `- "${t}"`).join('\n')}`),
    ];
    return lines.filter(Boolean).join('\n');
  }).join('\n\n');
}

// Short form for comparing products (category scan, copilot).
function summary(surveys) {
  const list = Array.isArray(surveys) ? surveys : [];
  if (!list.length) return null;
  return list.map((s) => { const { rated, issues } = aspects(s); return {
    title: s.title, fielded: s.fielded_from ? `${s.fielded_from} to ${s.fielded_to}` : null, completed: s.completed, respondents: s.respondents,
    screener: screens(s)[0] || null, ...s.headline,
    aspects_top2: Object.fromEntries(rated.map((a) => [a.aspect, a.top2])), problems_yes: Object.fromEntries(issues.map((i) => [i.issue, i.yes])),
    other: s.questions.filter((q) => (q.type === 'single' || q.type === 'multi') && !/overall.*satisf|re-?purchase|recommend|compared/i.test(q.q)).slice(0, 6).map((q) => ({ q: q.q, n: q.answered, answers: Object.fromEntries((q.options || []).map((o) => [o.label, o.share])) })),
  }; });
}

module.exports = { normalize, promptBlock, summary, aspects };
