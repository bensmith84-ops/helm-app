// Gorgias HTTP integration -> PLM support tickets, without using Gorgias's API
// allowance. Gorgias posts every new ticket message here (trigger "Ticket message
// created"); customer messages are stored like the pulled ones (lib/gorgias-sync)
// and the scheduled sync sorts and publishes them.
//
//   POST /gorgias-hook            public, checks the X-Helm-Token header
//   POST /plm-support-hook-info   admin: the URL, header and body to paste into Gorgias
//
// The token is derived from GORGIAS_API_KEY, so there is no extra secret to manage;
// rotating the Gorgias key rotates it.
const crypto = require('crypto');
const { _internal: { saveMessages } } = require('../lib/gorgias-sync');

const ORG = 'a0000000-0000-0000-0000-000000000001';
const HEADER = 'X-Helm-Token';

function hookToken() {
  const key = (process.env.GORGIAS_API_KEY || '').trim();
  return key ? crypto.createHmac('sha256', key).update('helm-gorgias-hook-v1').digest('hex') : null;
}
function sameToken(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// Gorgias fills the template as text, so a quote or newline in the message can
// break the JSON. Parse strictly first, then fall back to reading the fields
// (the template keeps "text" last for this reason).
function parseHook(raw) {
  if (raw && typeof raw === 'object') return raw;
  const s = String(raw || '');
  try { return JSON.parse(s); } catch {}
  const field = (k) => { const m = s.match(new RegExp(`"${k}"\\s*:\\s*"([^"]*)"`)); return m ? m[1] : null; };
  const t = s.match(/"text"\s*:\s*"([\s\S]*)"\s*}\s*$/);
  return { ticket_id: field('ticket_id'), message_id: field('message_id'), from_agent: field('from_agent'), created: field('created'), channel: field('channel'), text: t ? t[1].replace(/\\n/g, '\n').replace(/\\"/g, '"') : null };
}

const BODY_TEMPLATE = `{"ticket_id": "{{ticket.id}}", "message_id": "{{message.id}}", "from_agent": "{{message.from_agent}}", "created": "{{message.created_datetime}}", "channel": "{{ticket.channel}}", "text": "{{message.body_text}}"}`;

module.exports = function mount(app, { pool } = {}) {
  app.post('/gorgias-hook', async (req, res) => {
    const want = hookToken();
    if (!want) return res.status(503).json({ error: 'not_configured' });
    if (!sameToken(req.get(HEADER), want)) return res.status(401).json({ error: 'unauthorized' });
    const b = parseHook(req.body);
    const ticket = parseInt(b.ticket_id, 10);
    const fromAgent = String(b.from_agent).toLowerCase() === 'true';
    if (!ticket || fromAgent || !String(b.text || '').trim()) return res.status(204).end();
    try {
      const created = b.created && !isNaN(new Date(b.created)) ? new Date(b.created).toISOString() : new Date().toISOString();
      await saveMessages(pool, ORG, [{ id: b.message_id || `hook-${ticket}-${created}`, ticket_id: ticket, from_agent: false, created_datetime: created, channel: b.channel || null, stripped_text: String(b.text) }]);
      res.status(200).json({ ok: true });
    } catch (e) {
      console.error('[gorgias-hook]', e?.message);
      res.status(500).json({ error: 'save_failed' });
    }
  });

  app.post('/plm-support-hook-info', (req, res) => {
    const token = hookToken();
    if (!token) return res.json({ success: false, error: "Gorgias isn't connected yet." });
    const base = (process.env.OAUTH_REDIRECT_BASE || `https://${req.get('host')}`).replace(/\/$/, '');
    res.json({ success: true, url: `${base}/gorgias-hook`, header_name: HEADER, header_value: token, body: BODY_TEMPLATE, trigger: 'Ticket message created' });
  });
};

module.exports._internal = { parseHook, hookToken, BODY_TEMPLATE };
