// POST /plm-support-sync - pulls Gorgias support tickets into PLM Reviews (see lib/gorgias-sync.js).
// Runs from /cron (job 'plm-support-sync'); admins can also call it. Members use
// /plm-reviews { action: 'support_sync' } for a shorter run from the Reviews tab.
const { syncGorgias } = require('../lib/gorgias-sync');

const ORG = 'a0000000-0000-0000-0000-000000000001';

module.exports = function mount(app, { pool, anthropicFactory, fetchImpl = fetch } = {}) {
  app.post('/plm-support-sync', async (req, res) => {
    try {
      const body = req.body || {};
      const out = await syncGorgias({ pool, orgId: body.org_id || ORG, budgetMs: Math.min(Number(body.budget_ms) || 600000, 780000), fetchImpl, anthropicFactory });
      // Not connected is not a failure (cron stays green until the key is added).
      res.json(out.error ? { ...out, error: out.error } : out);
    } catch (e) {
      console.error('[plm-support-sync]', e?.message);
      res.status(500).json({ error: e?.message || String(e) });
    }
  });
};
