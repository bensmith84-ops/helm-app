const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function harness({ fbUsers = {}, profiles = [] } = {}) {
  const calls = [];
  const pool = { query: async (sql, p) => {
    calls.push([sql.replace(/\s+/g, ' ').trim(), p]);
    if (/FROM profiles WHERE LOWER\(email\)/.test(sql)) return { rows: profiles.filter((x) => x.email.toLowerCase() === String(p[0]).toLowerCase()) };
    if (/FROM org_memberships/.test(sql)) return { rows: [] };
    return { rows: [], rowCount: 1 };
  } };
  const created = [];
  const admin = { auth: () => ({
    getUserByEmail: async (e) => { if (fbUsers[e]) return fbUsers[e]; throw new Error('user-not-found'); },
    createUser: async (u) => { const x = { uid: 'FbUid' + created.length + 'xxxxxxxxxxxxxxxxxxxxx', ...u }; created.push(x); return x; },
    generateEmailVerificationLink: async () => 'https://verify.example/link',
  }) };
  const app = express(); app.use(express.json());
  require('../src/routes/invite-user')(app, { pool, admin });
  return { app, calls, created };
}
async function post(app, body) {
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try { const res = await fetch(`http://127.0.0.1:${srv.address().port}/invite-user`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, body: await res.json() }; }
  finally { srv.close(); }
}

test('invite: Earth Breeze address gets a UUID profile and membership, no Firebase user', async () => {
  const h = harness();
  const r = await post(h.app, { email: 'New.Person@earthbreeze.com', display_name: 'New Person', role: 'member' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(UUID.test(r.body.user_id));
  assert.equal(h.created.length, 0);
  const ins = h.calls.find(([s]) => s.startsWith('INSERT INTO profiles'));
  assert.equal(ins[1][0], r.body.user_id); assert.equal(ins[1][4], null, 'linked on first Google sign-in');
  assert.ok(h.calls.some(([s]) => s.startsWith('INSERT INTO org_memberships')));
});

test('invite: an unverified Firebase user left by a failed invite is not linked', async () => {
  const h = harness({ fbUsers: { 'x@earthbreeze.com': { uid: 'orphan', emailVerified: false } } });
  const r = await post(h.app, { email: 'x@earthbreeze.com' });
  assert.equal(r.status, 200); assert.ok(UUID.test(r.body.user_id));
  assert.equal(h.calls.find(([s]) => s.startsWith('INSERT INTO profiles'))[1][4], null);
});

test('invite: outside address creates a Firebase user but a UUID Helm id', async () => {
  const h = harness();
  const r = await post(h.app, { email: 'partner@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(UUID.test(r.body.user_id)); assert.equal(h.created.length, 1);
  const ins = h.calls.find(([s]) => s.startsWith('INSERT INTO profiles'));
  assert.equal(ins[1][0], r.body.user_id); assert.equal(ins[1][4], h.created[0].uid);
});

test('invite: existing profile is reused whatever the email case', async () => {
  const h = harness({ profiles: [{ id: '11111111-1111-4111-8111-111111111111', email: 'jo@earthbreeze.com', firebase_uid: null, org_id: null }] });
  const r = await post(h.app, { email: 'JO@earthbreeze.com' });
  assert.equal(r.body.user_id, '11111111-1111-4111-8111-111111111111'); assert.equal(r.body.existing, true);
  assert.ok(!h.calls.some(([s]) => s.startsWith('INSERT INTO profiles')));
});
