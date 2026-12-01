// POST /qbo-balance-trend - month-end balance sheet totals from QuickBooks, for the
// Balance Sheet page's trend chart. Asks QBO for the BalanceSheet report with one
// column per month, so every month-end is what the books say today (not a stored
// snapshot from the day it was synced).
//
// Body: { start: "2026-01-01", end: "2026-12-02" }   (defaults: Jan 1 this year to today)
// Response: { months: [{ key: "2026-01", label: "Jan 2026", end: "2026-01-31" }],
//   series: { "total assets": [..], "total liabilities": [..], "total equity": [..], ... } }  (labels lower-cased)
const { qboFetch, getQboBase, getActiveConnection, ensureToken } = require('../lib/qbo');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0; };

// Every Summary row in the report ("Total Assets", "Total Current Liabilities", ...),
// keyed by its label, with one value per month column.
function summaries(report) {
  const out = {};
  const walk = (rows) => {
    for (const r of rows || []) {
      const s = r.Summary?.ColData;
      if (s && s[0]?.value) out[String(s[0].value).trim().toLowerCase()] = s.slice(1).map((c) => num(c.value));
      if (r.Rows?.Row) walk(r.Rows.Row);
    }
  };
  walk(report?.Rows?.Row);
  return out;
}

function months(report) {
  return (report?.Columns?.Column || []).slice(1).map((c) => {
    const md = Object.fromEntries((c.MetaData || []).map((m) => [m.Name, m.Value]));
    const end = md.EndDate || null;
    return { key: end ? end.slice(0, 7) : c.ColTitle, label: c.ColTitle, end };
  });
}

module.exports = function (app, { pool }) {
  app.post('/qbo-balance-trend', async (req, res) => {
    try {
      const b = req.body || {};
      const today = new Date().toISOString().slice(0, 10);
      const start = DATE_RE.test(b.start || '') ? b.start : `${today.slice(0, 4)}-01-01`;
      const end = DATE_RE.test(b.end || '') && b.end <= today ? b.end : today;
      if (start > end) return res.status(400).json({ error: 'start is after end' });
      const conn = await getActiveConnection(pool);
      if (!conn) return res.status(503).json({ error: 'QuickBooks is not connected' });
      const token = await ensureToken(pool, conn);
      const url = `${getQboBase()}/v3/company/${conn.realm_id}/reports/BalanceSheet?start_date=${start}&end_date=${end}&summarize_column_by=Month&accounting_method=Accrual&minorversion=65`;
      const report = await qboFetch(url, token);
      const m = months(report);
      const series = summaries(report);
      if (!m.length || !series['total assets']) {
        console.error('[qbo-balance-trend] unexpected report', JSON.stringify({ cols: (report?.Columns?.Column || []).map((c) => c.ColTitle), labels: Object.keys(series).slice(0, 30), fault: report?.Fault || null }).slice(0, 2000));
        return res.status(502).json({ error: `QuickBooks returned no balance sheet totals for that range (${m.length} columns, ${Object.keys(series).length} total rows)`, labels: Object.keys(series).slice(0, 30) });
      }
      return res.json({ start, end, months: m, series, currency: report?.Header?.Currency || 'USD', generated_at: new Date().toISOString() });
    } catch (e) {
      console.error('[qbo-balance-trend]', e?.message);
      return res.status(500).json({ error: e?.message || String(e) });
    }
  });
};

module.exports._internal = { summaries, months };
