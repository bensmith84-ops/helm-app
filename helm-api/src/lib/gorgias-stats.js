// Tickets closed per month from Gorgias's statistics API, for cost per ticket.
// Gorgias has two statistics APIs: the legacy one (POST /api/stats/total-tickets-closed
// with a period filter) and the newer reporting one (POST /api/reporting/stats with
// scope tickets-closed). Their response shapes aren't documented in detail, so the
// count is the first number found under a "value"-like key; the raw reply is kept
// so a shape change shows up instead of a silent zero.
const { _internal: { config } } = require('./gorgias-sync');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The first finite number under a key that names a count/value, depth-first.
function findCount(j, depth = 0) {
  if (j == null || depth > 8) return null;
  if (typeof j === 'number' && Number.isFinite(j)) return depth === 0 ? j : null;
  if (Array.isArray(j)) { for (const x of j) { const v = findCount(x, depth + 1); if (v != null) return v; } return null; }
  if (typeof j !== 'object') return null;
  for (const k of ['value', 'count', 'total', 'ticketCount', 'TicketEnriched.ticketCount']) {
    const v = j[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) return Number(v);
  }
  for (const [k, v] of Object.entries(j)) {
    if (/prev|previous|delta|change|percent/i.test(k)) continue;
    if (v && typeof v === 'object') { const x = findCount(v, depth + 1); if (x != null) return x; }
  }
  return null;
}

async function post(cfg, path, body, fetchImpl) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetchImpl(cfg.base + path, { method: 'POST', headers: { Authorization: cfg.auth, Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 429) { const ra = parseFloat(r.headers?.get?.('retry-after')); await sleep(Math.min(30000, Number.isFinite(ra) ? ra * 1000 : 2000 * 2 ** attempt)); continue; }
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch {}
    return { ok: r.ok, status: r.status, json: j, text: text.slice(0, 600) };
  }
  return { ok: false, status: 429, json: null, text: 'rate limited' };
}

// start/end: ISO datetimes (end exclusive).
async function ticketsClosed({ start, end, fetchImpl = fetch, cfg = config() } = {}) {
  if (!cfg) { const e = new Error('Gorgias is not connected (GORGIAS_API_KEY, GORGIAS_DOMAIN and GORGIAS_EMAIL).'); e.status = 400; throw e; }
  const tries = [
    ['legacy', '/stats/total-tickets-closed', { filters: { period: { start_datetime: start, end_datetime: end } } }],
    ['reporting', '/reporting/stats', { query: { scope: 'tickets-closed', timezone: 'UTC', filters: [{ member: 'periodStart', operator: 'afterDate', values: [start] }, { member: 'periodEnd', operator: 'beforeDate', values: [end] }] } }],
  ];
  const errors = [];
  for (const [source, path, body] of tries) {
    const r = await post(cfg, path, body, fetchImpl);
    if (r.status === 401 || r.status === 403) throw new Error(`Gorgias refused the API key for statistics (${r.status}). The key's user needs access to Statistics.`);
    const n = r.ok ? findCount(r.json) : null;
    if (n != null) return { value: Math.round(n), source };
    errors.push(`${source}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  }
  const e = new Error(`Couldn't read tickets closed from Gorgias. ${errors.join(' | ')}`); e.status = 502; throw e;
}

module.exports = { ticketsClosed, findCount };
