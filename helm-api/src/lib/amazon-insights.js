// Amazon review topics for a product card.
//
// Amazon's Customer Feedback API (SP-API, 2024-06-01) analyses every review of an
// ASIN over the last six months: the positive and negative topics customers raise,
// how often (share of reviews), how much each moves the star rating, short review
// snippets and a monthly trend. Helium 10's review analysis passes the same data
// through, wrapped as {topics_mentions, topics_star_rating_impact, trends}, so one
// normaliser reads both: a Helium 10 file imported by hand, and a direct pull once
// Helm has its own SP-API credentials.

const MARKETPLACES = { US: 'ATVPDKIKX0DER', CA: 'A2EUQ1WTGCTBG2', MX: 'A1AM78C64UM0Y8', UK: 'A1F83G8C2ARO7P', DE: 'A1PA6795UKMFR9', FR: 'A13V1IB3VIYZZH', IT: 'APJ6JRA9NG5V4', ES: 'A1RKKUPIHCS9HS', JP: 'A1VC38T7YXB528' };
const MARKET_BY_ID = Object.fromEntries(Object.entries(MARKETPLACES).map(([k, v]) => [v, k]));

// An ASIN from an ASIN, an Amazon product link or a short link's text.
function parseAsin(v) {
  const s = String(v || '').trim();
  if (/^[A-Za-z0-9]{10}$/.test(s)) return s.toUpperCase();
  const m = s.match(/(?:\/dp\/|\/gp\/product\/|\/product-reviews\/|\/gp\/aw\/d\/|[?&]asin=)([A-Za-z0-9]{10})(?=[/?&#]|$)/i);
  return m ? m[1].toUpperCase() : null;
}

const num = (v) => (v == null || v === '' || !isFinite(Number(v)) ? null : Number(v));
const pick = (t) => t?.parentAsinMetrics?.numberOfMentions != null ? t.parentAsinMetrics : (t?.asinMetrics || {});
const snips = (t) => [...new Set([...(t?.reviewSnippets || []), ...(t?.subtopics || []).flatMap((x) => x.reviewSnippets || [])].map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 6);

// Topic lists by mentions and by star-rating impact, merged by topic name.
function mergeTopics(byMentions = [], byImpact = []) {
  const out = new Map();
  for (const t of [...byMentions, ...byImpact]) {
    if (!t?.topic) continue;
    const m = pick(t); const cur = out.get(t.topic) || { topic: t.topic, snippets: [], subtopics: [] };
    cur.mentions = cur.mentions ?? num(m.numberOfMentions);
    cur.share = cur.share ?? num(m.occurrencePercentage);
    cur.impact = cur.impact ?? num(m.starRatingImpact) ?? num(t.asinMetrics?.starRatingImpact);
    cur.category_share = cur.category_share ?? num(t.browseNodeMetrics?.occurrencePercentage?.allProducts);
    cur.category_impact = cur.category_impact ?? num(t.browseNodeMetrics?.starRatingImpact?.allProducts);
    cur.snippets = [...new Set([...cur.snippets, ...snips(t)])].slice(0, 6);
    if (!cur.subtopics.length) cur.subtopics = (t.subtopics || []).map((x) => ({ name: x.subtopic, mentions: num(x.metrics?.numberOfMentions), share: num(x.metrics?.occurrencePercentage) })).filter((x) => x.name).slice(0, 6);
    out.set(t.topic, cur);
  }
  return [...out.values()].sort((a, b) => (b.mentions || 0) - (a.mentions || 0));
}

// Monthly share of reviews for each topic, oldest first: [{month: 'YYYY-MM', share}].
function trendSeries(list = []) {
  const out = {};
  for (const t of list) {
    if (!t?.topic) continue;
    out[t.topic] = (t.trendMetrics || []).map((m) => ({ month: String(m.dateRange?.endDate || '').slice(0, 7), share: num(m.parentAsinMetrics?.occurrencePercentage ?? m.asinMetrics?.occurrencePercentage), category: num(m.browseNodeMetrics?.occurrencePercentage?.allProducts) }))
      .filter((x) => x.month).sort((a, b) => a.month.localeCompare(b.month));
  }
  return out;
}

// One product's data (Helium 10's `data`, or the wrapper Helm builds from SP-API) → stored shape.
function normalize(raw, { source = 'helium10' } = {}) {
  const d = raw?.data && (raw.data.topics_mentions || raw.data.asin) ? raw.data : raw;
  if (!d || typeof d !== 'object') throw new Error('That isn\'t Amazon review topic data.');
  const tm = d.topics_mentions || {}; const ti = d.topics_star_rating_impact || {}; const tr = d.trends || {};
  const asin = parseAsin(d.asin || tm.asin || ti.asin || tr.asin);
  if (!asin) throw new Error('No ASIN in the data.');
  const positive = mergeTopics(tm.topics?.positiveTopics, ti.topics?.positiveTopics);
  const negative = mergeTopics(tm.topics?.negativeTopics, ti.topics?.negativeTopics);
  if (!positive.length && !negative.length) throw new Error(`Amazon has no review topics for ${asin} yet. It needs enough recent reviews.`);
  const range = tm.dateRange || ti.dateRange || {};
  const l = d.listing || {};
  return {
    source, asin,
    marketplace: d.marketplace || MARKET_BY_ID[tm.marketplaceId] || 'US',
    item_name: tm.itemName || ti.itemName || tr.itemName || l.title || null,
    from: String(range.startDate || '').slice(0, 10) || null, to: String(range.endDate || '').slice(0, 10) || null,
    rating: num(l.rating), review_count: num(l.review_count), price: num(l.price), brand: l.brand || null,
    positive, negative,
    trends: { positive: trendSeries(tr.reviewTrends?.positiveTopics), negative: trendSeries(tr.reviewTrends?.negativeTopics) },
    fetched_at: new Date().toISOString(),
  };
}

// Several products in one file: {items:[...]}, an array, or one product.
function splitItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.items)) return raw.items;
  return [raw];
}

// Plain text for the read-out prompt.
function promptBlock(ai) {
  if (!ai) return '';
  const line = (t) => `- ${t.topic}: ${t.share != null ? Math.round(t.share) + '% of reviews' : (t.mentions || '?') + ' mentions'}${t.impact != null ? `, star impact ${t.impact > 0 ? '+' : ''}${t.impact}` : ''}${t.snippets?.length ? ` — "${t.snippets.slice(0, 2).join('"; "')}"` : ''}`;
  return `Amazon's own analysis of all ${ai.item_name ? `"${ai.item_name}" ` : ''}reviews (ASIN ${ai.asin}${ai.from ? `, ${ai.from} to ${ai.to}` : ''}${ai.rating ? `, ${ai.rating}★ from ${ai.review_count || '?'} ratings` : ''}). Shares are of reviews that mention a positive or a negative topic.\nComplaints:\n${ai.negative.slice(0, 8).map(line).join('\n')}\nPraise:\n${ai.positive.slice(0, 8).map(line).join('\n')}`;
}

// ── Direct pull from SP-API (needs Helm's own developer app) ──
// Credentials come from env (AMAZON_LWA_CLIENT_ID, AMAZON_LWA_CLIENT_SECRET,
// AMAZON_SP_REFRESH_TOKEN) or, if those aren't set, straight from Secret Manager
// (amazon-lwa-client-id, amazon-lwa-client-secret, amazon-sp-refresh-token), so
// the connection works as soon as the secrets exist, with no redeploy.
const SECRETS = { client_id: ['AMAZON_LWA_CLIENT_ID', 'amazon-lwa-client-id'], client_secret: ['AMAZON_LWA_CLIENT_SECRET', 'amazon-lwa-client-secret'], refresh_token: ['AMAZON_SP_REFRESH_TOKEN', 'amazon-sp-refresh-token'] };
let credCache = null;
async function readSecret(name, fetchImpl) {
  const { googleToken } = require('./google-jwt');
  const project = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT || 'helm-496923';
  const token = await googleToken('https://www.googleapis.com/auth/cloud-platform', { fetchImpl });
  const r = await fetchImpl(`https://secretmanager.googleapis.com/v1/projects/${project}/secrets/${name}/versions/latest:access`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 404) return null;
  if (r.status === 403) { const e = new Error(`Helm can't read the ${name} secret. Give helm-app-runtime@helm-496923.iam.gserviceaccount.com the Secret Manager Secret Accessor role on it.`); e.status = 400; throw e; }
  if (!r.ok) throw new Error(`Secret Manager ${r.status}`);
  const j = await r.json();
  return Buffer.from(j.payload?.data || '', 'base64').toString('utf8').trim() || null;
}
async function spApiCreds({ fetchImpl = fetch } = {}) {
  const env = Object.fromEntries(Object.entries(SECRETS).map(([k, [e]]) => [k, (process.env[e] || '').trim()]));
  if (Object.values(env).every(Boolean)) return env;
  if (credCache && credCache.exp > Date.now()) return credCache.value;
  let value = null;
  if (process.env.K_SERVICE || process.env.AMAZON_SECRETS_FROM_GSM) {
    const got = {};
    for (const [k, [, name]] of Object.entries(SECRETS)) got[k] = await readSecret(name, fetchImpl);
    value = Object.values(got).every(Boolean) ? got : null;
  }
  credCache = { value, exp: Date.now() + (value ? 30 : 2) * 60000 };
  return value;
}
function spApiConfigured() { return Object.values(SECRETS).every(([e]) => (process.env[e] || '').trim()); }
async function lwaToken(creds, fetchImpl) {
  const r = await fetchImpl('https://api.amazon.com/auth/o2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: creds.refresh_token, client_id: creds.client_id, client_secret: creds.client_secret }).toString() });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Amazon sign-in failed (${j.error_description || j.error || r.status}). Check the three amazon-* secrets.`);
  return j.access_token;
}
async function spApiPull(asin, { marketplace = 'US', fetchImpl = fetch } = {}) {
  const creds = await spApiCreds({ fetchImpl });
  if (!creds) { const e = new Error("Amazon isn't connected to Helm yet, so it can't pull this itself. Once the three amazon-* secrets are in Secret Manager it works with no redeploy. Until then, ask Claude to pull the ASIN from Helium 10 and use Import Amazon topics."); e.status = 400; e.code = 'not_connected'; throw e; }
  const token = await lwaToken(creds, fetchImpl);
  const host = (process.env.AMAZON_SP_HOST || 'https://sellingpartnerapi-na.amazon.com').replace(/\/$/, '');
  const mid = MARKETPLACES[marketplace] || MARKETPLACES.US;
  const get = async (path) => {
    const r = await fetchImpl(`${host}/customerFeedback/2024-06-01/items/${asin}/${path}${path.includes('?') ? '&' : '?'}marketplaceId=${mid}`, { headers: { 'x-amz-access-token': token, accept: 'application/json' } });
    const j = await r.json().catch(() => ({}));
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Amazon: ${(j.errors || []).map((x) => x.message).join('; ') || r.status}`);
    return j;
  };
  const [byMentions, byImpact, trends] = await Promise.all([get('reviews/topics?sortBy=MENTIONS'), get('reviews/topics?sortBy=STAR_RATING_IMPACT'), get('reviews/trends')]);
  if (!byMentions && !byImpact) { const e = new Error(`Amazon has no review topics for ${asin}. Check the ASIN, or it may not have enough recent reviews.`); e.status = 400; throw e; }
  return normalize({ asin, marketplace, topics_mentions: byMentions, topics_star_rating_impact: byImpact, trends }, { source: 'amazon' });
}

module.exports = { parseAsin, normalize, splitItems, promptBlock, spApiConfigured, spApiCreds, spApiPull, MARKETPLACES, _reset: () => { credCache = null; } };
