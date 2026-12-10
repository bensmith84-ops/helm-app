const test = require('node:test');
const assert = require('node:assert/strict');
const { buildOrg, cleanNote, newToken, TOKEN_RE } = require('../src/lib/zbb-share');

const people = [
  { id: 'ceo', name: 'Ceo', title: 'CEO', department: 'Exec', manager_id: null, status: 'keep', is_existing: true, currency: 'USD', salary: 300000, bonus: 50000, current_salary: 280000, note: 'secret', responsibilities: ['Run it'], kpis: [{ name: 'EBITDA', target: '25M' }] },
  { id: 'vp', name: 'Vp', title: 'VP Ops', department: 'Ops', manager_id: 'ceo', status: 'remove', is_existing: true, currency: 'USD', salary: 0, current_salary: 200000 },
  { id: 'mgr', name: 'Mgr', title: 'Ops Manager', department: 'Ops', manager_id: 'vp', status: 'keep', is_existing: true, currency: 'PHP', salary: 1200000, current_salary: 1100000 },
  { id: 'new', name: 'Head of Data', title: 'Head of Data', department: 'Tech', manager_id: 'ceo', status: 'new', is_existing: false, currency: 'USD', salary: 180000 },
];

test('zbb share: current view matches Helm\'s chart: new roles in, removed crossed out, no pay', () => {
  const o = buildOrg(people, { view: 'current' });
  assert.deepEqual(o.map((p) => p.id).sort(), ['ceo', 'mgr', 'new', 'vp']);
  assert.ok(o.every((p) => !('pay' in p) && !('note' in p) && !('responsibilities' in p)));
  assert.equal(o.find((p) => p.id === 'vp').change, 'removed');
  assert.equal(o.find((p) => p.id === 'new').change, 'new');
  assert.ok(o.filter((p) => p.id === 'ceo' || p.id === 'mgr').every((p) => !('change' in p)));
  assert.equal(o.find((p) => p.id === 'mgr').manager_id, 'vp');
});

test('zbb share: plan view hides removed people and re-parents their team', () => {
  const o = buildOrg(people, { view: 'plan' });
  assert.deepEqual(o.map((p) => p.id).sort(), ['ceo', 'mgr', 'new']);
  assert.equal(o.find((p) => p.id === 'mgr').manager_id, 'ceo');
  assert.equal(o.find((p) => p.id === 'new').change, 'new');
});

test('zbb share: plan_changes marks removed and new', () => {
  const o = buildOrg(people, { view: 'plan_changes' });
  assert.equal(o.find((p) => p.id === 'vp').change, 'removed');
  assert.equal(o.find((p) => p.id === 'new').change, 'new');
  assert.equal(o.find((p) => p.id === 'ceo').change, undefined);
});

test('zbb share: pay and roles only when the link allows, never the internal note', () => {
  const o = buildOrg(people, { view: 'plan', show_pay: true, show_roles: true }, { PHP: 0.02 });
  const ceo = o.find((p) => p.id === 'ceo');
  assert.deepEqual(ceo.pay, { currency: 'USD', current: 280000, salary: 300000, bonus: 50000, months: 12, current_usd: 280000, plan_usd: 350000, change_pct: 7.1 });
  assert.deepEqual(ceo.responsibilities, ['Run it']);
  assert.equal(o.find((p) => p.id === 'mgr').pay.plan_usd, 24000);
  assert.equal(ceo.note, undefined);
  const cur = buildOrg(people, { view: 'current', show_pay: true });
  const neu = cur.find((p) => p.id === 'new').pay;
  assert.equal(neu.current, null); assert.equal(neu.plan_usd, 180000);
  const vp = cur.find((p) => p.id === 'vp').pay;            // removed: paid 0 months, no % change
  assert.equal(vp.current, 200000); assert.equal(vp.plan_usd, 0); assert.equal(vp.change_pct, null);
  assert.equal(buildOrg(people, { view: 'current' })[0].pay, undefined);
});

test('zbb share: note edit keys are hashed and checked by shape', () => {
  const { hashKey, KEY_RE } = require('../src/lib/zbb-share');
  const k = newToken();
  assert.match(k, KEY_RE);
  assert.equal(hashKey(k).length, 64);
  assert.notEqual(hashKey(k), hashKey(newToken()));
  assert.doesNotMatch('../x', KEY_RE);
});

test('zbb share: notes are trimmed and tokens are URL-safe', () => {
  assert.deepEqual(cleanNote({ author: '  Jo   Smith ', body: ' hi \r\n there ' }), { author: 'Jo Smith', body: 'hi \n there' });
  assert.equal(cleanNote({ body: 'x'.repeat(5000) }).body.length, 2000);
  const t = newToken(); assert.match(t, TOKEN_RE);
});
