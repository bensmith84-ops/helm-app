// POST /public-org - shared org chart for zero-based budget share links (no Helm login).
//   { action: 'get',  token }                              -> { org, people, notes }
//   { action: 'note', token, person_id?, author, body }     -> { note, key }
//   { action: 'note_edit',   token, id, key, body }          -> { note }
//   { action: 'note_delete', token, id, key }                -> { ok }
// The key comes back once, when the note is posted; the page keeps it in that
// browser so the author (and only they) can edit or delete the note later.
// The token is the only credential: a revoked or unknown token gets the same
// "not available" answer. What a link shows is decided by its own settings
// (lib/zbb-share.js); pay and responsibilities only leave the server when the
// owner turned them on for that link.
const crypto = require('crypto');
const { buildOrg, cleanNote, newToken, hashKey, KEY_RE, TOKEN_RE } = require('../lib/zbb-share');

const UUID_RE = /^[0-9a-f-]{36}$/i;
// At most 20 notes per link per address in 10 minutes, and 300 per link per day.
const WINDOW_MS = 10 * 60 * 1000; const PER_ADDR = 20; const PER_LINK_DAY = 300;
const hits = new Map();
function limited(key, max, ms) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < ms);
  if (arr.length >= max) { hits.set(key, arr); return true; }
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 86400000)) hits.delete(k);
  return false;
}
const addrHash = (req) => crypto.createHash('sha256')
  .update(String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() + '|zbb-share')
  .digest('hex').slice(0, 24);

module.exports = function (app, { pool }) {
  app.post('/public-org', async (req, res) => {
    try {
      const b = (req.body && typeof req.body === 'object') ? req.body : {};
      const token = String(b.token || '');
      const gone = () => res.status(404).json({ error: 'This org chart is not available. The link may have been turned off.' });
      if (!TOKEN_RE.test(token)) return gone();
      const { rows: [link] } = await pool.query(
        `SELECT l.*, p.name AS plan_name, p.year, p.settings
           FROM zbb_share_links l JOIN zbb_plans p ON p.id = l.plan_id
          WHERE l.token = $1 AND l.revoked_at IS NULL`, [token]);
      if (!link) return gone();

      const loadPeople = async () => (await pool.query(
        `SELECT id, name, title, department, manager_id, status, is_existing, profile_id, currency, salary, bonus,
                current_salary, start_month, end_month, responsibilities, kpis, sort_order
           FROM zbb_people WHERE plan_id = $1`, [link.plan_id])).rows;

      if (b.action === 'get') {
        const people = buildOrg(await loadPeople(), link, link.settings?.fx);
        const vis = new Set(people.map((p) => p.id));
        const { rows: notes } = await pool.query(
          `SELECT id, person_id, author, body, created_at, edited_at, resolved_at IS NOT NULL AS resolved
             FROM zbb_share_notes WHERE link_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [link.id]);
        pool.query(`UPDATE zbb_share_links SET views = views + 1, last_viewed_at = now() WHERE id = $1`, [link.id]).catch(() => {});
        return res.json({
          org: { title: link.label || 'Org chart', view: link.view, show_pay: link.show_pay, show_roles: link.show_roles, allow_notes: link.allow_notes, year: link.year },
          people,
          notes: notes.filter((n) => !n.person_id || vis.has(n.person_id)),
        });
      }

      if (b.action === 'note') {
        if (!link.allow_notes) return res.status(403).json({ error: 'Notes are turned off for this link.' });
        const { author, body } = cleanNote(b);
        if (!author) return res.status(400).json({ error: 'Add your name so others know who left the note.' });
        if (!body) return res.status(400).json({ error: 'Write a note first.' });
        let personId = null;
        if (b.person_id) {
          if (!UUID_RE.test(String(b.person_id))) return res.status(400).json({ error: 'Unknown person.' });
          const people = buildOrg(await loadPeople(), link, link.settings?.fx);
          if (!people.some((p) => p.id === b.person_id)) return res.status(400).json({ error: 'Unknown person.' });
          personId = b.person_id;
        }
        const h = addrHash(req);
        if (limited(`${link.id}|${h}`, PER_ADDR, WINDOW_MS) || limited(`${link.id}|day`, PER_LINK_DAY, 86400000)) {
          return res.status(429).json({ error: 'Too many notes for now. Please try again in a few minutes.' });
        }
        const key = newToken();
        const { rows: [note] } = await pool.query(
          `INSERT INTO zbb_share_notes (link_id, plan_id, person_id, author, body, source_hash, edit_key_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, person_id, author, body, created_at, edited_at, false AS resolved`,
          [link.id, link.plan_id, personId, author, body, h, hashKey(key)]);
        return res.json({ note, key });
      }

      if (b.action === 'note_edit' || b.action === 'note_delete') {
        if (!link.allow_notes) return res.status(403).json({ error: 'Notes are turned off for this link.' });
        const id = String(b.id || ''); const key = String(b.key || '');
        const denied = () => res.status(403).json({ error: 'Only the person who wrote this note can change it, from the browser they wrote it in.' });
        if (!UUID_RE.test(id) || !KEY_RE.test(key)) return denied();
        if (limited(`${link.id}|${addrHash(req)}|edit`, 60, WINDOW_MS)) return res.status(429).json({ error: 'Too many changes for now. Please try again in a few minutes.' });
        if (b.action === 'note_delete') {
          const r = await pool.query(
            `UPDATE zbb_share_notes SET deleted_at = now()
              WHERE id = $1 AND link_id = $2 AND edit_key_hash = $3 AND deleted_at IS NULL`, [id, link.id, hashKey(key)]);
          return r.rowCount ? res.json({ ok: true }) : denied();
        }
        const { body } = cleanNote({ author: 'x', body: b.body });
        if (!body) return res.status(400).json({ error: 'Write a note first, or delete it instead.' });
        const { rows: [note] } = await pool.query(
          `UPDATE zbb_share_notes SET body = $4, edited_at = now()
            WHERE id = $1 AND link_id = $2 AND edit_key_hash = $3 AND deleted_at IS NULL
            RETURNING id, person_id, author, body, created_at, edited_at, resolved_at IS NOT NULL AS resolved`,
          [id, link.id, hashKey(key), body]);
        return note ? res.json({ note }) : denied();
      }

      return res.status(400).json({ error: 'unknown action' });
    } catch (e) {
      console.error('[public-org]', e?.message || e);
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  });
};

module.exports._internal = { limited };
