const test = require('node:test');
const assert = require('node:assert');
const { syncGorgias, _internal } = require('../src/lib/gorgias-sync');
const { redact, walk, saveMessages, ticketText } = _internal;

test('gorgias: redacts contact details and card-like numbers', () => {
  const t = redact('Hi, I am jane.doe@example.com, call me on +1 (555) 123-4567. Card 4111 1111 1111 1111. The sheets left white streaks.');
  assert.ok(!/example\.com|555|4111/.test(t), t);
  assert.ok(t.includes('white streaks'));
});

test('gorgias: not connected without key, domain and email', async () => {
  delete process.env.GORGIAS_API_KEY;
  const out = await syncGorgias({ pool: { query: () => { throw new Error('should not touch db'); } }, orgId: 'o' });
  assert.deepEqual(out, { skipped: 'not_connected' });
});

function page(items, next) { return { ok: true, status: 200, json: async () => ({ data: items, meta: { next_cursor: next } }) }; }

test('gorgias: walk follows cursors and stops at the last item already seen', async () => {
  const pages = {
    '': page([{ id: 3, created_datetime: '2026-11-03' }, { id: 2, created_datetime: '2026-11-02' }], 'c2'),
    c2: page([{ id: 1, created_datetime: '2026-11-01' }, { id: 0, created_datetime: '2026-10-31' }], 'c3'),
  };
  const calls = []; const seen = [];
  const fetchImpl = async (u) => { calls.push(u); const c = new URL(u).searchParams.get('cursor') || ''; return pages[c]; };
  const cfg = { base: 'https://x.gorgias.com/api', auth: 'Basic x' };
  const r = await walk(cfg, 'messages', { cursor: null, stopAt: '2026-10-31', deadline: Date.now() + 5000, fetchImpl, onPage: async (it) => seen.push(...it.map((x) => x.id)) });
  assert.deepEqual(seen, [3, 2, 1]);
  assert.equal(r.done, true); assert.equal(r.maxAt, '2026-11-03'); assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('order_by=created_datetime:desc'));
});

test('gorgias: keeps only customer messages, one row per ticket', async () => {
  let sent = null;
  const pool = { query: async (sql, params) => { sent = JSON.parse(params[2]); return { rowCount: sent.length }; } };
  const n = await saveMessages(pool, 'o', [
    { id: 1, ticket_id: 9, from_agent: false, created_datetime: '2026-11-02', stripped_text: 'Sheets do not dissolve in cold water' },
    { id: 2, ticket_id: 9, from_agent: true, created_datetime: '2026-11-02T01', stripped_text: 'Sorry to hear that' },
    { id: 3, ticket_id: 9, from_agent: false, created_datetime: '2026-11-01', body_text: 'my email is a@b.co' },
  ]);
  assert.equal(n, 1);
  assert.equal(sent[0].at, '2026-11-01');
  assert.equal(sent[0].msgs.length, 2);
  assert.ok(!JSON.stringify(sent).includes('Sorry to hear'));
  assert.ok(!JSON.stringify(sent).includes('a@b.co'));
  assert.ok(ticketText({ msgs: sent[0].msgs, csat_score: 2, csat_comment: 'still streaky' }).includes('satisfaction survey: 2/5'));
});

test('reviews: support tickets get their own share of the read-out sample', () => {
  const { sampleReviews } = require('../src/routes/plm-reviews')._internal;
  const rows = [
    ...[...Array(300)].map((_, i) => ({ rating: (i % 5) + 1, body: 'r', source: 'csv' })),
    ...[...Array(200)].map(() => ({ rating: null, title: 'Residue · negative', body: 't', source: 'cx' })),
  ];
  const lines = sampleReviews(rows);
  const cx = lines.filter((l) => l.includes('[support ticket')).length;
  assert.equal(cx, 80); assert.ok(lines.length <= 300);
  const only = sampleReviews(rows.filter((r) => r.source === 'cx'));
  assert.equal(only.length, 200);
});

test('bazaarvoice: keeps quality/value, recommend, incentivised and collection, never reviewer details', () => {
  const { bvRow, sampleReviews } = require('../src/routes/plm-reviews')._internal;
  const r = bvRow({ Id: '415913370', ProductId: '10235446722797', Rating: 5, Title: 'Wonderful product!', ReviewText: 'All stains were gone.', SubmissionTime: '2026-10-24T22:24:23.000+00:00',
    CampaignId: 'BV_PIE_MPR', IsRecommended: true, IsSyndicated: false, UserNickname: 'Someone', UserLocation: 'Somewhere',
    ContextDataValues: { Age: { Value: '65orOver' }, Gender: { Value: 'Female' }, IncentivizedReview: { Value: 'False' } },
    SecondaryRatings: { Value: { Value: 4 }, Quality: { Value: 5 } }, Badges: {} });
  assert.deepEqual(r.meta, { quality: 5, value: 4, recommended: true, incentivized: false, solicited: true, campaign: 'BV_PIE_MPR' });
  assert.equal(r.reviewed_at, '2026-10-24'); assert.equal(r.external_id, '415913370');
  assert.ok(!/Someone|Somewhere|Female|65or/.test(JSON.stringify(r)));
  const line = sampleReviews([{ ...r }])[0];
  assert.ok(line.includes('asked') && line.includes('quality 5') && line.includes('value 4'), line);
});

test('gorgias: waits out 429s and stops quietly when out of time', async () => {
  process.env.GORGIAS_MIN_GAP_MS = '1';
  delete require.cache[require.resolve('../src/lib/gorgias-sync')];
  const { walk } = require('../src/lib/gorgias-sync')._internal;
  const cfg = { base: 'https://x.gorgias.com/api', auth: 'Basic x' };
  const hdr = (h) => ({ get: (k) => h[k.toLowerCase()] ?? null });
  let n = 0;
  const fetchImpl = async () => { n++; if (n === 1) return { ok: false, status: 429, headers: hdr({ 'retry-after': '0' }) };
    return { ok: true, status: 200, headers: hdr({ 'x-gorgias-account-api-call-limit': '5/40' }), json: async () => ({ data: [{ id: 1, created_datetime: '2026-11-01' }], meta: { next_cursor: null } }) }; };
  const seen = [];
  const r = await walk(cfg, 'messages', { cursor: null, stopAt: null, deadline: Date.now() + 10000, fetchImpl, onPage: async (it) => seen.push(...it) });
  assert.equal(r.done, true); assert.equal(seen.length, 1); assert.equal(n, 2);
  // Always limited, short deadline: no throw, just not done.
  const r2 = await walk(cfg, 'messages', { cursor: 'c', stopAt: null, deadline: Date.now() + 500, fetchImpl: async () => ({ ok: false, status: 429, headers: hdr({ 'retry-after': '20' }) }), onPage: async () => {} });
  assert.equal(r2.done, false); assert.equal(r2.cursor, 'c');
});

test('gorgias: text is cleaned of NULs and half emoji so jsonb accepts it', () => {
  const { safe } = require('../src/lib/gorgias-sync')._internal;
  const cut = safe('😀'.repeat(500), 801);
  assert.ok(!/[\ud800-\udbff]$/.test(cut)); assert.equal(cut.length, 800);
  assert.equal(safe('a\u0000b'), 'ab');
  assert.equal(safe('x\udc00y'), 'xy');
});

test('gorgias: classifier output sent as JSON text is still read', async () => {
  const { classifyBatch } = require('../src/lib/gorgias-sync')._internal;
  const tickets = [{ i: 0, product_feedback: true, category: 'dish_tabs', issue: 'dissolving', sentiment: 'negative', summary: 's', quote: 'q' }];
  const client = { messages: { create: async () => ({ usage: {}, content: [{ type: 'tool_use', name: 'submit_tickets', input: { tickets: JSON.stringify(tickets) } }] }) } };
  const r = await classifyBatch(client, [{ ticket_id: 1, msgs: [{ text: 'tabs not dissolving' }] }], []);
  assert.equal(r.out.length, 1); assert.equal(r.out[0].category, 'dish_tabs');
});

test('gorgias: product-level card matching', () => {
  const { pickCard } = _internal;
  const cards = [
    { id: 'sheets', name: 'Laundry Detergent Sheets Fresh Scent', category: 'laundry_sheets' },
    { id: 'sheets-ff', name: 'Laundry Detergent Sheets Fragrance Free', category: 'laundry_sheets' },
    { id: 'washer', name: 'Washing Machine Cleaner Tablets Fragrance-Free 1 Year Supply (24 tablets)', category: 'other' },
  ];
  const t = (category, product) => ({ product_feedback: true, category, product });
  // named categories: the customer has to name the product
  assert.equal(pickCard(t('laundry_sheets', 'sheets'), cards), 'sheets');
  assert.equal(pickCard(t('laundry_sheets', 'fragrance free'), cards), 'sheets-ff');
  assert.equal(pickCard(t('laundry_sheets', 'Earth Breeze detergent sheets'), cards), 'sheets');
  assert.equal(pickCard(t('laundry_sheets', 'dryer sheets'), cards), null);
  for (const p of ['Earth Breeze', 'your products', 'subscription', '', null]) assert.equal(pickCard(t('laundry_sheets', p), cards), null, p);
  assert.equal(pickCard({ ...t('laundry_sheets', 'laundry sheets'), issue: 'subscription_shipping' }, cards), null);
  assert.equal(pickCard(t('dish_tabs', 'dishwasher tabs'), cards), null); // no card of ours in that category
  // subscription complaints that name the product still stay off
  assert.equal(pickCard({ ...t('laundry_sheets', 'laundry sheets'), issue: 'value', summary: 'Too many sheets arriving on autoship, wants to cancel' }, cards), null);
  assert.equal(pickCard({ ...t('laundry_sheets', 'laundry sheets'), issue: 'other', quote: 'I have a backlog of sheets' }, cards), null);
  for (const q of ['A HOUSEHOLD OF 2 CAN NOT USE THIS MUCH LAUNDRY DETERGENT!!', 'Your upsells are excessive, my $30 order became $120', "We love your laundry sheets but we don't need any more right now"])
    assert.equal(pickCard({ ...t('laundry_sheets', 'laundry sheets'), issue: 'value', quote: q }, cards), null, q);
  // a product problem that mentions cancelling is still product feedback
  assert.equal(pickCard({ ...t('laundry_sheets', 'laundry sheets'), issue: 'residue', summary: 'Sheets leave residue so cancelling' }, cards), 'sheets');
  assert.equal(pickCard({ ...t('laundry_sheets', 'laundry sheets'), issue: 'value', summary: 'Need two sheets per load, poor value' }, cards), 'sheets');
  // 'other' only matches the product the customer names
  assert.equal(pickCard(t('other', 'washing machine cleaner'), cards), 'washer');
  assert.equal(pickCard(t('other', 'washer cleaning tablets'), cards), 'washer');
  assert.equal(pickCard(t('other', 'Earth Breeze washer tabs'), cards), 'washer');
  for (const p of ['dryer sheets', 'coffee machine cleaner', 'fragrance free products', 'Earth Breeze', null]) assert.equal(pickCard(t('other', p), cards), null, p);
  assert.equal(pickCard({ product_feedback: false, category: 'other', product: 'washing machine cleaner' }, cards), null);
});
