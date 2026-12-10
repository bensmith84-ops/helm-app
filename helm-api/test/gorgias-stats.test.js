const test = require('node:test');
const assert = require('node:assert');
const { findCount, ticketsClosed } = require('../src/lib/gorgias-stats');

test('gorgias stats: finds the count in the shapes Gorgias returns', () => {
  assert.equal(findCount({ data: { label: 'Tickets closed', data: { value: 4321, prev_value: 3999, delta: 8 } } }), 4321);
  assert.equal(findCount({ data: [{ 'TicketEnriched.ticketCount': '987' }] }), 987);
  assert.equal(findCount({ data: { previous: { value: 1 }, current: { value: 55 } } }), 55);
  assert.equal(findCount({ data: {} }), null);
});

test('gorgias stats: falls back to the reporting API and reports both failures', async () => {
  const cfg = { base: 'https://x.gorgias.com/api', auth: 'Basic x' };
  const calls = [];
  const mk = (map) => async (url, opt) => { calls.push(url); const [status, body] = map(url); return { ok: status < 300, status, headers: { get: () => null }, text: async () => JSON.stringify(body) }; };
  let r = await ticketsClosed({ start: 'a', end: 'b', cfg, fetchImpl: mk((u) => (/reporting/.test(u) ? [200, { data: [{ count: 12 }] }] : [404, {}])) });
  assert.deepEqual(r, { value: 12, source: 'reporting' });
  await assert.rejects(ticketsClosed({ start: 'a', end: 'b', cfg, fetchImpl: mk(() => [400, { error: 'bad' }]) }), /legacy: HTTP 400.*reporting: HTTP 400/);
  await assert.rejects(ticketsClosed({ start: 'a', end: 'b', cfg, fetchImpl: mk(() => [403, {}]) }), /refused/);
});
