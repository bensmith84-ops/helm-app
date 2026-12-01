const test = require('node:test');
const assert = require('node:assert');
const express = require('express');

function start(pool) {
  process.env.GORGIAS_API_KEY = 'test-key';
  delete require.cache[require.resolve('../src/routes/plm-support-hook')];
  const mount = require('../src/routes/plm-support-hook');
  const app = express();
  app.use('/gorgias-hook', express.text({ type: '*/*', limit: '1mb' }));
  app.use(express.json());
  mount(app, { pool });
  return new Promise((r) => { const srv = app.listen(0, () => r(srv)); });
}

test('gorgias hook: checks the token, skips agents, survives broken JSON', async () => {
  const saved = [];
  const pool = { query: async (sql, params) => { saved.push(JSON.parse(params[2])); return { rowCount: 1 }; } };
  const srv = await start(pool);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const { hookToken } = require('../src/routes/plm-support-hook')._internal;
  const post = (body, token = hookToken()) => fetch(`${base}/gorgias-hook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Helm-Token': token }, body });
  try {
    assert.equal((await post('{}', 'wrong')).status, 401);
    assert.equal((await post(JSON.stringify({ ticket_id: '7', message_id: '1', from_agent: 'True', text: 'Sorry about that' }))).status, 204);
    // A customer message with quotes and a newline breaks the template's JSON.
    const broken = '{"ticket_id": "7", "message_id": "2", "from_agent": "False", "created": "2026-12-01T10:00:00Z", "channel": "email", "text": "The "fresh" sheets left residue\nemail me at a@b.co"}';
    assert.equal((await post(broken)).status, 200);
    assert.equal(saved.length, 1);
    const row = saved[0][0];
    assert.equal(row.ticket_id, 7); assert.equal(row.channel, 'email');
    assert.ok(row.msgs[0].text.includes('"fresh" sheets left residue'));
    assert.ok(!row.msgs[0].text.includes('a@b.co'));
    const info = await (await fetch(`${base}/plm-support-hook-info`, { method: 'POST' })).json();
    assert.equal(info.header_value, hookToken()); assert.ok(info.url.endsWith('/gorgias-hook'));
    assert.ok(info.body.includes('{{message.body_text}}') && !/customer\.email/.test(info.body));
  } finally { srv.close(); }
});
