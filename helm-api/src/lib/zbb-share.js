// Shared org chart (zero-based budget share links).
//
// buildOrg(people, link, fx) turns a plan's zbb_people rows into what a link
// holder may see, following the link's choices:
//   view 'current'      the chart as Helm shows it: everyone, new roles marked
//                       new and people the plan removes crossed out; pay is
//                       current pay (plan pay for new roles, which have none)
//   view 'plan'         the planned org: removed people left out, new roles in
//                       (marked as open roles); pay is plan-year pay
//   view 'plan_changes' the planned org with removed people and new roles marked
//   show_pay            pay now and in the plan, as Helm's cards show it:
//                       current salary -> FY plan salary + bonus for the months
//                       paid, in pay currency and USD
//   show_roles          responsibilities and KPIs
// The internal note, months paid, profile ids and anything else on the row are
// never sent. People whose manager is left out report to their nearest manager
// still shown.
const crypto = require('crypto');

const DEFAULT_FX = { USD: 1, PHP: 0.01563, COP: 0.000319, CAD: 0.7163 };
const VIEWS = ['current', 'plan', 'plan_changes'];

function included(p, view) {
  if (view === 'plan') return p.status !== 'remove';
  return true;
}

// Months paid in the plan year, as Helm counts them.
const paidMonths = (p) => (p.status === 'remove'
  ? Math.max(0, Number(p.end_month) || 0)
  : Math.max(0, (Number(p.end_month) || 12) - (Number(p.start_month) || 1) + 1));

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
      if (view !== 'plan' && p.status === 'new') out.change = 'new';
      if (view === 'plan' && p.status === 'new') out.change = 'new';
      if (link.show_pay) {
        const cur = p.currency || 'USD';
        const rate = cur === 'USD' ? 1 : Number(rates[cur]) || 0;
        const existing = !!(p.is_existing || p.profile_id) && p.status !== 'new';
        const current = existing ? Number(p.current_salary) || 0 : null;
        const salary = Number(p.salary) || 0;
        const bonus = Number(p.bonus) || 0;
        const months = paidMonths(p);
        out.pay = {
          currency: cur, current, salary, bonus, months,
          current_usd: current == null ? null : Math.round(current * rate),
          plan_usd: Math.round((salary + bonus) * rate * months / 12),
          change_pct: current > 0 && p.status !== 'remove' ? Math.round((salary / current - 1) * 1000) / 10 : null,
        };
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
const hashKey = (k) => crypto.createHash('sha256').update(String(k || '') + '|zbb-note').digest('hex');
const KEY_RE = /^[A-Za-z0-9_-]{20,64}$/;

function cleanNote(b) {
  const author = String(b?.author == null ? '' : b.author).replace(/\s+/g, ' ').trim().slice(0, 80);
  const body = String(b?.body == null ? '' : b.body).replace(/\r\n/g, '\n').trim().slice(0, 2000);
  return { author, body };
}

module.exports = { buildOrg, included, newToken, cleanNote, hashKey, KEY_RE, paidMonths, TOKEN_RE, VIEWS, DEFAULT_FX };
