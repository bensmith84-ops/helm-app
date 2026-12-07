const test = require('node:test');
const assert = require('node:assert');
const amazon = require('../src/lib/amazon-insights');
const { cardFromAmazon, isPlaceholder } = require('../src/routes/plm-reviews')._internal;
const fixture = require('./fixtures/amazon-topics.json');

test('amazon: ASIN from an ASIN or any Amazon link', () => {
  assert.equal(amazon.parseAsin('b0gyq1pxlv'), 'B0GYQ1PXLV');
  assert.equal(amazon.parseAsin('https://www.amazon.com/Earth-Breeze-Dishwasher/dp/B0GYQ1PXLV/ref=sr_1_3?th=1'), 'B0GYQ1PXLV');
  assert.equal(amazon.parseAsin('https://www.amazon.com/gp/product/B07G28CM6P'), 'B07G28CM6P');
  assert.equal(amazon.parseAsin('https://amazon.com/product-reviews/B0FFVP3QQZ/'), 'B0FFVP3QQZ');
  assert.equal(amazon.parseAsin('Cascade pods'), null);
});

test('amazon: Helium 10 review analysis normalises to topics with shares, impact and snippets', () => {
  const ai = amazon.normalize(fixture);
  assert.equal(ai.asin, 'B0GYQ1PXLV');
  assert.equal(ai.rating, 4.4); assert.equal(ai.review_count, 726);
  assert.ok(ai.negative.length >= 3 && ai.positive.length >= 3);
  const sol = ai.negative.find((t) => t.topic === 'Solubility');
  assert.ok(sol, 'solubility topic kept');
  assert.equal(sol.impact, -0.17);
  assert.ok(sol.snippets.length > 0);
  assert.ok(ai.from && ai.to);
  assert.ok(Object.keys(ai.trends.negative).length > 0);
  const series = Object.values(ai.trends.negative)[0];
  assert.ok(series[0].month <= series[series.length - 1].month, 'trend oldest first');
  assert.match(amazon.promptBlock(ai), /Complaints:\n- /);
});

test('amazon: files with several products, and data with no topics', () => {
  assert.equal(amazon.splitItems({ items: [1, 2] }).length, 2);
  assert.equal(amazon.splitItems([1]).length, 1);
  assert.equal(amazon.splitItems({ data: {} }).length, 1);
  assert.throws(() => amazon.normalize({ asin: 'B0GYQ1PXLV', topics_mentions: { topics: {} } }), /no review topics/);
  assert.throws(() => amazon.normalize({ foo: 1 }), /No ASIN/);
});

test('amazon: a card added from just an ASIN takes its name and Amazon listing from the data', () => {
  const ai = amazon.normalize(fixture);
  const card = { name: 'Amazon B0GYQ1PXLV', asin: 'B0GYQ1PXLV', brand: null, listings: [] };
  assert.equal(isPlaceholder(card), true);
  const out = cardFromAmazon(card, { ...ai, brand: 'Earth Breeze' });
  assert.equal(out.brand, 'Earth Breeze');
  const cp = cardFromAmazon({ name: 'Amazon B0FT6PBCZ4', asin: 'B0FT6PBCZ4', listings: [] }, { ...ai, asin: 'B0FT6PBCZ4', brand: 'THE CLEAN PEOPLE', item_name: 'Clean People 100% Plastic-Free Dishwasher Detergent Tablets, 60ct, Lemon Verbena' });
  assert.equal(cp.name, '100% Plastic-Free Dishwasher Detergent Tablets'); assert.equal(cp.brand, 'The Clean People');
  assert.match(out.name, /^Dishwasher Detergent Tablets/);
  assert.equal(out.listings[0].url, 'https://www.amazon.com/dp/B0GYQ1PXLV');
  assert.equal(out.published_rating, 4.4);
  // A named card keeps its name; an existing Amazon listing is updated, not duplicated.
  const named = { name: 'Pure Clean Dishwasher Tablets', asin: null, listings: [{ retailer: 'amazon.com', url: 'https://www.amazon.com/dp/B0GYQ1PXLV', rating: 4.3, review_count: 600 }, { retailer: 'earthbreeze.com', url: 'https://earthbreeze.com/x', rating: 4.6, review_count: 100 }] };
  const o2 = cardFromAmazon(named, ai);
  assert.equal(o2.name, undefined); assert.equal(o2.asin, 'B0GYQ1PXLV');
  assert.equal(o2.listings.length, 2); assert.equal(o2.listings[0].review_count, 726);
  // Another ASIN's Amazon listing (same product, different pack) keeps the card's ratings.
  const other = { name: 'Complete Packs', asin: null, published_rating: 4.77, published_count: 155574, listings: [{ retailer: 'Amazon', url: 'https://www.amazon.com/dp/B01NGTV4J5', rating: 4.8, review_count: 109945 }] };
  const o3 = cardFromAmazon(other, ai);
  assert.equal(o3.listings, undefined); assert.equal(o3.published_count, undefined); assert.equal(o3.asin, 'B0GYQ1PXLV');
});

test('amazon: pulling without SP-API credentials says how to get the data instead', async () => {
  for (const k of ['AMAZON_LWA_CLIENT_ID', 'AMAZON_LWA_CLIENT_SECRET', 'AMAZON_SP_REFRESH_TOKEN']) delete process.env[k];
  await assert.rejects(amazon.spApiPull('B0GYQ1PXLV', { fetchImpl: async () => { throw new Error('no network'); } }), /isn't connected/);
});

test('amazon: SP-API pull reads topics by mentions and by impact, plus trends', async () => {
  Object.assign(process.env, { AMAZON_LWA_CLIENT_ID: 'id', AMAZON_LWA_CLIENT_SECRET: 'sec', AMAZON_SP_REFRESH_TOKEN: 'ref' });
  const d = fixture.data; const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const body = /auth\/o2/.test(url) ? { access_token: 'tok' } : /trends/.test(url) ? d.trends : /STAR_RATING/.test(url) ? d.topics_star_rating_impact : d.topics_mentions;
    return { ok: true, status: 200, json: async () => body };
  };
  const ai = await amazon.spApiPull('B0GYQ1PXLV', { fetchImpl });
  assert.equal(ai.source, 'amazon'); assert.equal(ai.asin, 'B0GYQ1PXLV');
  assert.ok(calls.some((u) => /customerFeedback\/2024-06-01\/items\/B0GYQ1PXLV\/reviews\/topics\?sortBy=MENTIONS&marketplaceId=ATVPDKIKX0DER/.test(u)));
  for (const k of ['AMAZON_LWA_CLIENT_ID', 'AMAZON_LWA_CLIENT_SECRET', 'AMAZON_SP_REFRESH_TOKEN']) delete process.env[k];
});

test('amazon: credentials come from Secret Manager on Cloud Run when env is empty', async () => {
  for (const k of ['AMAZON_LWA_CLIENT_ID', 'AMAZON_LWA_CLIENT_SECRET', 'AMAZON_SP_REFRESH_TOKEN']) delete process.env[k];
  process.env.K_SERVICE = 'helm-api'; amazon._reset();
  const vals = { 'amazon-lwa-client-id': 'cid', 'amazon-lwa-client-secret': 'csec', 'amazon-sp-refresh-token': 'rt' };
  const fetchImpl = async (url) => {
    if (/metadata/.test(url)) return { ok: true, status: 200, json: async () => ({ access_token: 'g' }) };
    const name = url.match(/secrets\/([^/]+)\//)[1];
    return { ok: true, status: 200, json: async () => ({ payload: { data: Buffer.from(vals[name]).toString('base64') } }) };
  };
  assert.deepEqual(await amazon.spApiCreds({ fetchImpl }), { client_id: 'cid', client_secret: 'csec', refresh_token: 'rt' });
  amazon._reset();
  const missing = async (url) => /metadata/.test(url) ? { ok: true, status: 200, json: async () => ({ access_token: 'g' }) } : { ok: false, status: 404, json: async () => ({}) };
  assert.equal(await amazon.spApiCreds({ fetchImpl: missing }), null);
  delete process.env.K_SERVICE; amazon._reset();
});
