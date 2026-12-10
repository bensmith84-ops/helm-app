// Shared org chart (zero-based budget share links).
//
// buildOrg(people, link, fx) turns a plan's zbb_people rows into what a link
// holder may see, following the link's choices:
//   view 'current'      today's org: existing staff only (new roles left out);
//                       people the plan removes stay in, crossed out, as in
//                       Helm's own chart; pay is current pay
//   view 'plan'         the planned org: removed people left out, new roles in
//                       (marked as open roles); pay is plan-year pay
//   view 'plan_changes' the planned org with removed people and new roles marked
//   show_pay            salary (+ bonus) in pay currency and USD
//   show_roles          responsibilities and KPIs
// The internal note, months paid, profile ids and anything else on the row are
// never sent. People whose manager is left out report to their nearest manager
// still shown.
const crypto = require('crypto');

const DEFAULT_FX = { USD: 1, PHP: 0.01563, COP: 0.000319, CAD: 0.7163 };
const VIEWS = ['current', 'plan', 'plan_changes'];

function included(p, view) {
  const existing = !!(p.is_existing || p.profile_id);
  if (view === 'current') return existing;
  if (view === 'plan') return p.status !== 'remove';
  return true;
}

function buildOrg(people, link, fx) {
  const view = VIEWS.includes(link.view) ? link.view : 'current';
  const rates = { ...DEFAULT_FX, ...(fx || {}) };
  const byId = new Map(people.map((p) => [p.id, p]));
  const shown = people.filter((p) => included(p, view));
  const vis = new Set(shown.map((p) => p.id));
  const parentOf = (p) => {
    let m = byId.get(p.manager_id); let guard = 0;
    while (m && !vis.has(m.id) && guard++ < 80) m = byId.get(m.manager_id);
    return m && vis.has(m.id) && m.id !== p.id ? m.id : null;
  };
  return shown
    .slice()
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || String(a.name).localeCompare(String(b.name)))
    .map((p) => {
      const out = { id: p.id, name: p.name, title: p.title || null, department: p.department || null, manager_id: parentOf(p) };
      if (p.status === 'remove' && view !== 'plan') out.change = 'removed';
      if (view === 'plan_changes' && p.status === 'new') out.change = 'new';
      if (view === 'plan' && p.status === 'new') out.change = 'new';
      if (link.show_pay) {
        const cur = p.currency || 'USD';
        const rate = cur === 'USD' ? 1 : Number(rates[cur]) || 0;
        const salary = view === 'current' ? Number(p.current_salary) || 0 : Number(p.salary) || 0;
        const bonus = view === 'current' ? 0 : Number(p.bonus) || 0;
        out.pay = { currency: cur, salary, bonus, usd: Math.round((salary + bonus) * rate) };
      }
      if (link.show_roles) {
        out.responsibilities = Array.isArray(p.responsibilities) ? p.responsibilities.slice(0, 30) : [];
        out.kpis = Array.isArray(p.kpis) ? p.kpis.slice(0, 20) : [];
      }
      return out;
    });
}

const newToken = () => crypto.randomBytes(24).toString('base64url');
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

// Notes: name up to 80 characters, note up to 2,000.
function cleanNote(b) {
  const author = String(b?.author == null ? '' : b.author).replace(/\s+/g, ' ').trim().slice(0, 80);
  const body = String(b?.body == null ? '' : b.body).replace(/\r\n/g, '\n').trim().slice(0, 2000);
  return { author, body };
}

module.exports = { buildOrg, included, newToken, cleanNote, TOKEN_RE, VIEWS, DEFAULT_FX };
