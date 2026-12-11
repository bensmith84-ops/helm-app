// POST /plm-reviews - review intelligence for the PLM.
//
// Actions (each run saved in plm_agent_runs, as the user):
//   suggest   { category, exclude? }       -> products worth tracking, each with a verified listing
//   research  { product_id }               -> listings, ratings and verbatim excerpts from the web; excerpts saved as reviews (source 'web')
//   analyze   { product_id }               -> AI read-out of the stored reviews, saved on the card
//   opps      { category }                 -> category matrix and opportunities from every card's read-out
//   bv_sync   { product_id }               -> pull the product's reviews from Bazaarvoice (needs BAZAARVOICE_PASSKEY)
//   support_sync {}                        -> a short Gorgias sync now (the full one runs every 30 minutes)
//   amazon_pull   { product_id }           -> Amazon's review topics for the card's ASIN (needs Helm's SP-API credentials)
//   amazon_import { product_id, data }     -> the same topics from a Helium 10 / Customer Feedback file
//   survey_import { product_id, data }     -> a customer survey summary (built in the browser from the export)
//   survey_remove { product_id, survey_id }
const crypto = require('crypto');
const amazon = require('../lib/amazon-insights');
const survey = require('../lib/survey-insights');
const { runAdvisor, resolveUserDb, makeClient, verifiedLink } = require('../lib/advisor/engine');
const { syncGorgias } = require('../lib/gorgias-sync');

const arr = (items) => ({ type: 'array', items });
const s = { type: 'string' }; const n = { type: 'number' };
const ATTRS = ['cleaning', 'stain_removal', 'dissolving', 'residue', 'scent', 'skin_sensitivity', 'fabric_care', 'ease_of_use', 'packaging', 'value', 'eco', 'consistency', 'subscription_shipping'];
const CATEGORY = { laundry_sheets: 'laundry detergent sheets', laundry_detergent: 'laundry detergent pods, powders and liquids', dish_tabs: 'dishwasher detergent tablets/pods', stain_remover: 'laundry stain remover sprays and pre-treaters', toilet: 'toilet bowl cleaner tablets', multi_surface: 'multi-surface cleaners (concentrates and sprays)', scent_booster: 'laundry scent boosters', other: 'household cleaning products' };

const theme = { type: 'object', properties: { theme: s, share: n, quotes: arr(s) }, required: ['theme'] };
const SCHEMAS = {
  suggest: { type: 'object', properties: { products: arr({ type: 'object', properties: { name: s, brand: s, retailer: s, url: s, rating: n, review_count: n, price: s, why: s }, required: ['name', 'brand', 'url'] }) }, required: ['products'] },
  research: { type: 'object', properties: {
    listings: arr({ type: 'object', properties: { retailer: s, url: s, rating: n, review_count: n, price: s }, required: ['retailer', 'url'] }),
    excerpts: arr({ type: 'object', properties: { quote: s, rating: n, url: s, source: s, date: s }, required: ['quote', 'url'] }),
    themes: arr(theme), notes: s,
    product: { type: 'object', properties: { brand: s, name: s }, description: 'The exact product: brand, and its name without the brand (only needed when the card has no name yet).' },
  }, required: ['excerpts'] },
  analyze: { type: 'object', properties: {
    summary: s,
    attributes: arr({ type: 'object', properties: { key: { type: 'string', enum: ATTRS }, score: n, mention_share: n, evidence: s }, required: ['key', 'score'] }),
    complaints: arr(theme), praise: arr(theme), unmet_needs: arr(s), language: arr(s),
    product_ideas: arr({ type: 'object', properties: { idea: s, evidence: s, type: s }, required: ['idea'] }),
  }, required: ['summary', 'attributes', 'complaints', 'praise'] },
  formula: { type: 'object', properties: {
    headline: s, current_formula: s,
    diagnosis: arr({ type: 'object', properties: { problem: s, cause: s, evidence: s, confidence: { type: 'string', enum: ['high', 'medium', 'low'] } }, required: ['problem', 'cause'] }),
    recommendations: arr({ type: 'object', properties: { change: s, why: s, ingredients: arr({ type: 'object', properties: { name: s, role: s, level: s }, required: ['name'] }), trade_offs: s, priority: { type: 'string', enum: ['now', 'next', 'later'] } }, required: ['change', 'why'] }),
    tests: arr({ type: 'object', properties: { test: s, method: s, pass: s }, required: ['test'] }),
    claims: arr({ type: 'object', properties: { claim: s, needs: s }, required: ['claim'] }),
    open_questions: arr(s),
  }, required: ['headline', 'diagnosis', 'recommendations'] },
  opps: { type: 'object', properties: {
    summary: s,
    matrix: arr({ type: 'object', properties: { attribute: { type: 'string', enum: ATTRS }, scores: { type: 'object', additionalProperties: { type: ['number', 'null'] } }, note: s }, required: ['attribute', 'scores'] }),
    opportunities: arr({ type: 'object', properties: {
      title: s, type: { type: 'string', enum: ['new_product', 'iterate', 'claim', 'packaging', 'price', 'positioning'] }, insight: s,
      evidence: arr({ type: 'object', properties: { product: s, quote: s }, required: ['product'] }),
      size: { type: 'string', enum: ['high', 'medium', 'low'] }, size_reason: s, target_product_ids: arr(s), brief: s,
    }, required: ['title', 'type', 'insight', 'brief'] }),
  }, required: ['summary', 'opportunities'] },
};

// A card added from just an ASIN is named "Amazon <ASIN>" until research or Amazon's data names it.
const isPlaceholder = (p) => !!p.asin && (!p.name || p.name.trim() === `Amazon ${p.asin}`);
// What Amazon's data adds to the card: the ASIN, a name for an unnamed card, and the Amazon listing.
function cardFromAmazon(product, ai) {
  const out = {};
  if (!product.asin) out.asin = ai.asin;
  if (isPlaceholder({ ...product, asin: product.asin || ai.asin }) && ai.item_name) {
    // "Clean People 100% Plastic-Free Dishwasher Tablets, 60ct, Lemon | ..." → "100% Plastic-Free Dishwasher Tablets"
    const brandWords = new Set(String(ai.brand || '').toLowerCase().split(/\s+/).filter(Boolean));
    const words = ai.item_name.split(/\s[|]\s|,\s/)[0].split(/\s+/);
    while (words.length > 1 && brandWords.has(words[0].toLowerCase().replace(/[^a-z0-9']/g, ''))) words.shift();
    out.name = words.join(' ').replace(/^[-–:|,\s]+/, '').slice(0, 120) || ai.item_name.slice(0, 120);
    const b = String(ai.brand || '').trim();
    if (b && !product.brand) out.brand = b === b.toUpperCase() ? b.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : b;
  }
  if (ai.rating != null) {
    const url = `https://www.amazon.com/dp/${ai.asin}`;
    const listings = [...(product.listings || [])];
    const amz = { retailer: 'Amazon', url, rating: ai.rating, review_count: ai.review_count, ...(ai.price ? { price: `$${ai.price.toFixed(2)}` } : {}) };
    const same = listings.findIndex((l) => /amazon\./.test(l.url || '') && l.url.toUpperCase().includes(ai.asin));
    const otherAmazon = listings.some((l) => /amazon\./.test(l.url || '') && l.review_count && !l.url.toUpperCase().includes(ai.asin));
    // Same ASIN: fresher numbers. Another Amazon listing with a count (e.g. a bigger pack of the
    // same product, sharing its reviews): leave the card's ratings alone. No Amazon listing: add it.
    if (same >= 0) listings[same] = { ...listings[same], ...amz, url: listings[same].url };
    else if (otherAmazon) return out;
    else listings.push(amz);
    out.listings = listings;
    const rated = listings.filter((l) => l.rating && l.review_count);
    const cnt = rated.reduce((a, l) => a + Number(l.review_count), 0);
    if (cnt) { out.published_count = cnt; out.published_rating = Math.round((rated.reduce((a, l) => a + Number(l.rating) * Number(l.review_count), 0) / cnt) * 100) / 100; }
  }
  return out;
}

// Amazon topics, short, for comparing brands.
function amazonSummary(ai) {
  const t = (x) => ({ topic: x.topic, share: x.share != null ? Math.round(x.share) : null, impact: x.impact, quote: x.snippets?.[0] });
  return { asin: ai.asin, rating: ai.rating, ratings: ai.review_count, from: ai.from, to: ai.to, complaints: ai.negative.slice(0, 6).map(t), praise: ai.positive.slice(0, 6).map(t) };
}

const hash = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 20);
const srcFromUrl = (u) => { const h = (() => { try { return new URL(u).hostname; } catch { return ''; } })(); return /amazon\./.test(h) ? 'amazon' : /walmart\./.test(h) ? 'walmart' : /target\./.test(h) ? 'target' : 'web'; };
const clip = (t, k) => (t && t.length > k ? t.slice(0, k) + '…' : t || '');

// Pick up to ~300 reviews for the read-out, keeping every low rating first.
// Support tickets ('cx', no rating) get their own share so they neither crowd out
// reviews nor get dropped.
// The site a quote came from (amazon.com, the brand's own site, reddit.com...).
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const isUnpublished = (r) => r.moderation === 'rejected' || r.moderation === 'pending';
function sampleReviews(rows) {
  const cx = rows.filter((r) => r.source === 'cx');
  const unpub = rows.filter((r) => r.source !== 'cx' && isUnpublished(r));
  const revs = rows.filter((r) => r.source !== 'cx' && !isUnpublished(r));
  const low = revs.filter((r) => r.rating != null && r.rating <= 3);
  const rest = revs.filter((r) => !(r.rating != null && r.rating <= 3));
  const cxN = Math.min(cx.length, revs.length ? 80 : 300);
  // Rejected and pending reviews are mostly complaints: give them their own share so they
  // inform the read-out without crowding out published low-star reviews.
  const unN = Math.min(unpub.length, revs.length ? 90 : 300);
  const lowN = Math.min(low.length, unN ? 130 : 180);
  const out = [...low.slice(0, lowN), ...unpub.slice(0, unN), ...cx.slice(0, cxN), ...rest.slice(0, Math.max(0, 300 - lowN - unN - cxN))];
  let budget = 70000; const lines = [];
  for (const r of out) {
    const m = r.meta || {};
    const tags = [m.solicited ? 'asked' : null, m.incentivized ? 'incentivised' : null, m.recommended === false ? 'would not recommend' : null, m.quality != null ? `quality ${m.quality}` : null, m.value != null ? `value ${m.value}` : null].filter(Boolean).join(', ');
    const line = r.source === 'cx' ? `- [support ticket${r.reviewed_at ? ' ' + r.reviewed_at : ''}] ${clip(r.title, 60)}: ${clip(r.body, 500)}` : `- [${r.rating ?? '?'}★ ${r.source}${hostOf(r.url) ? ' @' + hostOf(r.url) : ''}${r.reviewed_at ? ' ' + r.reviewed_at : ''}${tags ? ' · ' + tags : ''}${isUnpublished(r) ? ` · not published (${r.moderation})` : ''}] ${clip(r.title, 120)}${r.title ? ': ' : ''}${clip(r.body, 600)}`;
    if ((budget -= line.length) < 0) break;
    lines.push(line);
  }
  return lines;
}

// Bazaarvoice review -> extra fields worth keeping (no reviewer details).
function bvMeta(x) {
  const sec = x.SecondaryRatings || {};
  const ctx = x.ContextDataValues || {};
  const inc = ctx.IncentivizedReview?.Value ?? (x.Badges?.incentivizedReview ? 'True' : null);
  const campaign = x.CampaignId || null;
  const meta = {
    quality: sec.Quality?.Value ?? null, value: sec.Value?.Value ?? null,
    recommended: typeof x.IsRecommended === 'boolean' ? x.IsRecommended : null,
    incentivized: inc == null ? null : String(inc).toLowerCase() === 'true',
    solicited: campaign ? /^BV_PIE|SAMPL/i.test(campaign) : null,
    campaign, syndicated: x.IsSyndicated === true ? true : null,
  };
  return Object.fromEntries(Object.entries(meta).filter(([, v]) => v != null));
}
const bvRow = (x) => ({ source: 'bazaarvoice', external_id: String(x.Id), rating: x.Rating ?? null, title: x.Title || null, body: x.ReviewText || null, reviewed_at: (x.SubmissionTime || '').slice(0, 10) || null, verified: x.Badges?.verifiedPurchaser ? true : null, url: null, meta: bvMeta(x) });

async function bazaarvoiceReviews(product, fetchImpl) {
  const key = (process.env.BAZAARVOICE_PASSKEY || '').trim();
  if (!key) { const e = new Error("Bazaarvoice isn't connected. Until it is, export reviews from the Bazaarvoice portal and use Upload CSV."); e.status = 400; throw e; }
  if (!product.bv_product_id) { const e = new Error('Set this card\'s Bazaarvoice product ID first.'); e.status = 400; throw e; }
  const host = (process.env.BAZAARVOICE_HOST || 'https://api.bazaarvoice.com').replace(/\/$/, '');
  const out = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const u = `${host}/data/reviews.json?apiversion=5.4&passkey=${encodeURIComponent(key)}&Filter=ProductId:${encodeURIComponent(product.bv_product_id)}&Sort=SubmissionTime:desc&Limit=100&Offset=${offset}`;
    const r = await fetchImpl(u); const j = await r.json();
    if (j.HasErrors) throw new Error('Bazaarvoice: ' + (j.Errors || []).map((x) => x.Message).join('; '));
    const res = j.Results || [];
    out.push(...res.map(bvRow));
    if (res.length < 100 || out.length >= (j.TotalResults || 0)) break;
  }
  return out;
}

// Terms or sites a product's reviews must not include (e.g. "Power Pebbles" for a
// newer product with a similar name). A term matches page addresses with spaces
// as hyphens too, so "power pebbles" catches /products/power-pebbles-....
function excludeMatcher(terms) {
  const t = (Array.isArray(terms) ? terms : []).map((x) => String(x || '').toLowerCase().trim()).filter((x) => x.length > 1);
  if (!t.length) return () => false;
  const forms = t.flatMap((x) => [x, x.replace(/\s+/g, '-'), x.replace(/\s+/g, '')]);
  return (...texts) => { const h = texts.map((x) => String(x || '').toLowerCase()).join(' '); return forms.some((f) => h.includes(f)); };
}

module.exports = function mount(app, { pool, anthropicFactory, verifyFirebase, fetchImpl = fetch } = {}) {
  const verifyFb = verifyFirebase || ((t) => require('firebase-admin').auth().verifyIdToken(t));

  app.post('/plm-reviews', async (req, res) => {
    let who = null; let runId = null;
    try {
      who = await resolveUserDb(req, { pool, verifyFirebase: verifyFb, fetchImpl });
      if (who.error) return res.status(who.error[0]).json({ success: false, error: who.error[1] });
      const body = req.body || {}; const action = body.action;
      if (!['suggest', 'research', 'analyze', 'opps', 'formula', 'formula_category', 'bv_sync', 'support_sync', 'amazon_pull', 'amazon_import', 'survey_import', 'survey_remove'].includes(action)) return res.status(400).json({ success: false, error: 'Unknown action' });
      const noAi = ['bv_sync', 'support_sync', 'amazon_pull', 'amazon_import', 'survey_import', 'survey_remove'];
      if (!noAi.includes(action) && !(process.env.ANTHROPIC_API_KEY || '').trim()) return res.json({ success: false, error: 'ANTHROPIC_API_KEY not set' });
      const db = who.db;
      if (action === 'support_sync') {
        const out = await syncGorgias({ pool, orgId: who.orgId, budgetMs: 50000, maxTickets: 100, fetchImpl, anthropicFactory });
        if (out.skipped === 'not_connected') return res.json({ success: false, error: "Gorgias isn't connected yet." });
        if (out.skipped === 'already_running') return res.json({ success: true, running: true });
        return res.json({ success: !out.error, error: out.error || undefined, result: out });
      }
      let product = null;
      if (['research', 'analyze', 'formula', 'bv_sync', 'amazon_pull', 'amazon_import', 'survey_import', 'survey_remove'].includes(action)) {
        if (!body.product_id) return res.status(400).json({ success: false, error: 'product_id required' });
        product = (await db.get(`/plm_review_products?id=eq.${encodeURIComponent(body.product_id)}&select=*`))?.[0];
        if (!product) return res.status(404).json({ success: false, error: 'Product card not found' });
      }
      const category = product?.category || body.category || 'other';

      // Bazaarvoice: no AI, just a sync.
      if (action === 'bv_sync') {
        const rows = await bazaarvoiceReviews(product, fetchImpl);
        const had = new Set(((await db.get(`/plm_reviews?product_id=eq.${product.id}&source=eq.bazaarvoice&select=external_id&limit=10000`)) || []).map((r) => r.external_id));
        let saved = 0;
        for (let i = 0; i < rows.length; i += 500) {
          const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, org_id: who.orgId, product_id: product.id }));
          // Re-syncs fill in the extra fields on reviews already stored.
          const d = await db.upsertMany('plm_reviews', chunk, 'product_id,source,external_id', { merge: true });
          saved += Array.isArray(d) ? d.filter((r) => !had.has(r.external_id)).length : 0;
        }
        return res.json({ success: true, fetched: rows.length, saved });
      }

      // Amazon review topics: no AI, saved on the card.
      if (action === 'amazon_pull' || action === 'amazon_import') {
        let ai;
        if (action === 'amazon_pull') {
          if (!product.asin) return res.status(400).json({ success: false, error: "Add this product's Amazon ASIN or link in Details first." });
          ai = await amazon.spApiPull(product.asin, { marketplace: body.marketplace || 'US', fetchImpl });
        } else {
          if (!body.data) return res.status(400).json({ success: false, error: 'data required' });
          ai = amazon.normalize(body.data, { source: body.source || 'helium10' });
          if (product.asin && product.asin !== ai.asin && !body.relink) return res.status(400).json({ success: false, error: `This card is linked to ${product.asin}, but the file is for ${ai.asin}.`, code: 'asin_mismatch' });
        }
        await db.update('plm_review_products', `id=eq.${product.id}`, { ...cardFromAmazon(body.relink ? { ...product, asin: null } : product, ai), amazon_insights: ai, amazon_insights_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        return res.json({ success: true, asin: ai.asin, positive: ai.positive.length, negative: ai.negative.length, from: ai.from, to: ai.to });
      }

      // Customer surveys: no AI, saved on the card (a re-import of the same survey replaces it).
      if (action === 'survey_import' || action === 'survey_remove') {
        const list = Array.isArray(product.surveys) ? product.surveys : [];
        let next;
        if (action === 'survey_import') {
          const s = survey.normalize(body.data, { product_name: `${product.brand ? product.brand + ' ' : ''}${product.name}` });
          next = [...list.filter((x) => x.id !== s.id), { ...s, imported_at: new Date().toISOString(), imported_by: who.userId }];
        } else next = list.filter((x) => x.id !== String(body.survey_id || ''));
        await db.update('plm_review_products', `id=eq.${product.id}`, { surveys: next.slice(-20), updated_at: new Date().toISOString() });
        return res.json({ success: true, surveys: next.length });
      }

      const client = makeClient(anthropicFactory);
      const titles = { suggest: 'Suggest products to track', research: 'Research reviews', analyze: 'Analyse reviews', opps: 'Find opportunities', formula: 'Formula recommendations', formula_category: 'Range formula recommendations' };
      const row = await db.insert('plm_agent_runs', { org_id: who.orgId, program_id: product?.program_id || null, kind: `review_${action}`, title: `${titles[action]}${product ? ': ' + product.name : ` · ${CATEGORY[category] || category}`}`, status: 'running', input: { product_id: product?.id || null, category }, created_by: who.userId });
      runId = row?.id;
      const base = { client, db, userId: who.userId, orgId: who.orgId, allowWrites: false };
      let run; let result;

      if (action === 'suggest') {
        const exclude = (body.exclude || []).slice(0, 40).join('; ');
        run = await runAdvisor({ ...base, mode: 'sourcing', task: 'review_suggest', question: `Category: ${CATEGORY[category] || category}.${exclude ? `\nAlready tracked: ${exclude}` : ''}`, resultSchema: SCHEMAS.suggest, maxSearch: 10, maxFetch: 8 });
        result = { products: (run.result?.products || []).map((p) => ({ ...p, url: verifiedLink(p.url, run) })).filter((p) => p.url) };
      } else if (action === 'research') {
        const excl = product.exclude_terms || []; const isExcluded = excludeMatcher(excl);
        const known = (product.listings || []).map((l) => l.url).filter(Boolean).filter((u) => !isExcluded(u));
        const unnamed = isPlaceholder(product);
        run = await runAdvisor({ ...base, mode: 'sourcing', task: 'review_research', question: `Product: ${unnamed ? `the product at https://www.amazon.com/dp/${product.asin} (open it first to find the brand and product name, and fill "product")` : `${product.brand ? product.brand + ' ' : ''}${product.name}`} (${CATEGORY[category] || category}).${product.asin && !unnamed ? ` Amazon ASIN ${product.asin} (https://www.amazon.com/dp/${product.asin}).` : ''}${known.length ? `\nKnown listing pages:\n${known.map((u) => '- ' + u).join('\n')}` : ''}${excl.length ? `\nThese are different products; leave out any page or review about them: ${excl.join('; ')}.` : ''}\nOnly use reviews of this exact product, not other products from the same brand.`, resultSchema: SCHEMAS.research, maxSearch: 10, maxFetch: 10 });
        const r = run.result || {};
        const listings = (r.listings || []).map((l) => ({ ...l, url: verifiedLink(l.url, run) })).filter((l) => l.url && !isExcluded(l.url, l.retailer));
        const excerpts = (r.excerpts || []).map((x) => ({ ...x, url: verifiedLink(x.url, run) })).filter((x) => x.url && x.quote && !isExcluded(x.url, x.quote));
        if (excerpts.length) {
          await db.upsertMany('plm_reviews', excerpts.map((x) => ({ org_id: who.orgId, product_id: product.id, source: srcFromUrl(x.url) === 'web' ? 'web' : srcFromUrl(x.url), external_id: 'web-' + hash(x.url, x.quote), rating: x.rating ?? null, title: null, body: x.quote.slice(0, 600), reviewed_at: /^\d{4}-\d{2}-\d{2}/.test(x.date || '') ? x.date.slice(0, 10) : null, url: x.url, verified: null })), 'product_id,source,external_id');
        }
        const merged = [...(product.listings || [])];
        for (const l of listings) { const i = merged.findIndex((m) => m.url === l.url); if (i >= 0) merged[i] = { ...merged[i], ...l }; else merged.push(l); }
        const rated = merged.filter((l) => l.rating && l.review_count);
        const cnt = rated.reduce((a, l) => a + Number(l.review_count), 0);
        const named = unnamed && r.product?.name ? { name: String(r.product.name).trim().slice(0, 160), brand: String(r.product.brand || '').trim().slice(0, 80) || product.brand || null } : {};
        await db.update('plm_review_products', `id=eq.${product.id}`, { ...named, listings: merged, researched_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...(cnt ? { published_count: cnt, published_rating: Math.round((rated.reduce((a, l) => a + Number(l.rating) * Number(l.review_count), 0) / cnt) * 100) / 100 } : {}) });
        result = { listings, excerpts_saved: excerpts.length, themes: r.themes || [], notes: r.notes || null };
      } else if (action === 'analyze') {
        const isExcluded = excludeMatcher(product.exclude_terms);
        const rows = ((await db.get(`/plm_reviews?product_id=eq.${product.id}&select=rating,title,body,source,reviewed_at,meta,url,moderation&order=reviewed_at.desc.nullslast&limit=3000`)) || []).filter((x) => !isExcluded(x.url, x.title, x.body));
        const amz = amazon.promptBlock(product.amazon_insights);
        const srv = survey.promptBlock(product.surveys);
        if (!rows?.length && !amz && !srv) throw new Error('No reviews stored for this product yet. Research it, add its Amazon ASIN, upload a CSV or a survey, or wait for support tickets to sync first.');
        const lines = sampleReviews(rows || []);
        run = await runAdvisor({ ...base, mode: 'chemist', task: 'review_analyze', question: `Product: ${product.brand ? product.brand + ' ' : ''}${product.name}${product.is_ours ? ' (Earth Breeze, ours)' : ''}. Category: ${CATEGORY[category] || category}.\n${product.published_rating ? `Retailer listings show ${product.published_rating}★ from ${product.published_count || '?'} ratings overall.\n` : ''}${amz ? `\n${amz}\nAmazon's topics cover every Amazon review, so weigh them heavily for shares and scores; use the individual entries below for detail and quotes.\n\n` : ''}${srv ? `${srv}\nThe survey measures each aspect directly from customers who were asked; use it to anchor attribute scores (a top-2 box near 90% is strong, under 70% is a weakness) and treat its problem rates as how often issues happen across customers, not just among complainers. Name the survey when you use it.\n\n` : ''}${(rows || []).length} reviews and support tickets stored; ${lines.length} included below (low ratings first, then support tickets, then the rest).${lines.some((l) => l.includes('· not published')) ? ` Lines marked "not published" are reviews customers submitted that were rejected or are pending moderation on our site, so the public never saw them. Treat them as real customer feedback (some may be spam, off-topic or about shipping and service rather than the product); they're why published ratings look better than what customers experience. In the summary, say where complaints come mostly from unpublished reviews.` : ''}${!product.is_ours ? ` This is a competitor: everything here is what the public can see, and brands moderate reviews on their own sites the way we do, so their own-site reviews (lines marked @ their domain) are the most filtered. Weight Amazon (its review topics and amazon.com quotes), other retailers and forums above the brand's own site, and say in the summary if the complaints are thin because the evidence is curated.` : ''}\n\n${lines.join('\n')}`, resultSchema: SCHEMAS.analyze, maxSearch: 0, maxFetch: 0 });
        if (!run.result) throw new Error('The read-out did not finish. Try again.');
        result = { ...run.result, based_on: lines.length, stored: (rows || []).length, amazon: amz ? { asin: product.amazon_insights.asin, from: product.amazon_insights.from, to: product.amazon_insights.to } : undefined, surveys: srv ? product.surveys.map((x) => ({ id: x.id, title: x.title, completed: x.completed })) : undefined };
        await db.update('plm_review_products', `id=eq.${product.id}`, { insights: result, analyzed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      } else if (action === 'formula') {
        if (!product.is_ours) throw new Error('Formula recommendations are for our own products.');
        if (!product.insights) throw new Error('Read the reviews on this card first.');
        const links = await db.get(`/plm_program_review_links?select=program_id&product_id=eq.${product.id}`).catch(() => []);
        const programId = product.program_id || links?.[0]?.program_id || null;
        const stats = (await db.get(`/plm_review_product_stats?select=*&product_id=eq.${product.id}`).catch(() => []))?.[0] || {};
        const comps = (await db.get(`/plm_review_products?category=eq.${encodeURIComponent(category)}&is_ours=eq.false&select=name,brand,insights,published_rating`).catch(() => [])) || [];
        const oppsRun = (await db.get(`/plm_agent_runs?kind=eq.review_opps&status=eq.done&input->>category=eq.${encodeURIComponent(category)}&select=result&order=created_at.desc&limit=1`).catch(() => []))?.[0];
        const ins = product.insights;
        const unpub = stats.unpub_n ? `\nUnpublished reviews: ${stats.unpub_n} rejected or pending reviews never shown publicly. Published 1-2★ share ${stats.rated_n ? Math.round((stats.low_n / stats.rated_n) * 100) : '?'}%, all feedback ${stats.all_rated_n ? Math.round((stats.all_low_n / stats.all_rated_n) * 100) : '?'}% (average ${stats.avg_rating ?? '?'}★ published vs ${stats.all_avg ?? '?'}★ all).` : '';
        const q = `Product: Earth Breeze ${product.name}. Category: ${CATEGORY[category] || category}.${programId ? ` Linked program id: ${programId}.` : ' No program is linked.'}${unpub}
\n## Our read-out\n${JSON.stringify({ summary: ins.summary, attributes: ins.attributes, complaints: ins.complaints, praise: (ins.praise || []).slice(0, 4), unmet_needs: ins.unmet_needs, product_ideas: ins.product_ideas })}
${amazon.promptBlock(product.amazon_insights) ? '\n' + amazon.promptBlock(product.amazon_insights) : ''}${survey.promptBlock(product.surveys) ? '\n' + survey.promptBlock(product.surveys) : ''}
\n## Competitors\n${comps.filter((c) => c.insights).map((c) => `- ${c.brand || ''} ${c.name}${c.published_rating ? ` (${c.published_rating}★)` : ''}: ${c.insights.summary || ''} Top praise: ${(c.insights.praise || []).slice(0, 2).map((t) => t.theme).join('; ')}`).join('\n') || '(none read)'}
${oppsRun?.result ? `\n## Category opportunities\n${JSON.stringify({ summary: oppsRun.result.summary, opportunities: (oppsRun.result.opportunities || []).map((o) => ({ title: o.title, type: o.type, insight: o.insight, brief: o.brief })) })}` : ''}`;
        run = await runAdvisor({ ...base, mode: 'chemist', task: 'review_formula', question: q.slice(0, 60000), program_id: programId || undefined, resultSchema: SCHEMAS.formula, maxSearch: 3, maxFetch: 2 });
        if (!run.result) throw new Error('The formula recommendations did not finish. Try again.');
        result = { ...run.result, program_id: programId, based_on_readout: product.analyzed_at };
        await db.update('plm_review_products', `id=eq.${product.id}`, { formula_recs: result, formula_recs_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      } else if (action === 'formula_category') {
        // One set of recommendations for our whole range in a category (kept on the run record).
        const all = (await db.get(`/plm_review_products?category=eq.${encodeURIComponent(category)}&select=id,name,brand,is_ours,program_id,insights,amazon_insights,surveys,published_rating,published_count`)) || [];
        const ours = all.filter((p) => p.is_ours && p.insights);
        if (!ours.length) {
          // A category we don't sell in yet: a concept formula for the product we'd launch,
          // aimed at the gaps every competitor shares, reading any programs already in flight.
          const compsReady = all.filter((p) => !p.is_ours && p.insights);
          if (!compsReady.length) throw new Error('Read the reviews on at least one product in this category first.');
          const links = all.length ? ((await db.get(`/plm_program_review_links?select=program_id&product_id=in.(${all.map((p) => p.id).join(',')})`).catch(() => [])) || []) : [];
          const asked = (Array.isArray(body.program_ids) ? body.program_ids : []).filter((x) => /^[0-9a-f-]{36}$/i.test(String(x)));
          const candIds = [...new Set([...all.map((p) => p.program_id), ...links.map((l) => l.program_id), ...asked].filter(Boolean))];
          const progs = candIds.length ? ((await db.get(`/plm_programs?id=in.(${candIds.join(',')})&select=id,name,current_stage,program_type,description`).catch(() => [])) || []) : [];
          const progIds = progs.map((g) => g.id);
          const cStats = Object.fromEntries((((await db.get(`/plm_review_product_stats?select=*&product_id=in.(${compsReady.map((p) => p.id).join(',')})`).catch(() => [])) || [])).map((x) => [x.product_id, x]));
          const oppsRun = (await db.get(`/plm_agent_runs?kind=eq.review_opps&status=eq.done&input->>category=eq.${encodeURIComponent(category)}&select=result&order=created_at.desc&limit=1`).catch(() => []))?.[0];
          const compBlock = compsReady.map((c) => `## ${c.brand ? c.brand + ' ' : ''}${c.name} [id ${c.id}]${c.published_rating ? ` · ${c.published_rating}★ (${c.published_count || '?'} ratings)` : ''} · ${cStats[c.id]?.n || 0} public quotes${c.amazon_insights ? ' + Amazon review topics' : ''}
${JSON.stringify({ summary: c.insights.summary, attributes: c.insights.attributes, complaints: (c.insights.complaints || []).slice(0, 6), praise: (c.insights.praise || []).slice(0, 4), unmet_needs: c.insights.unmet_needs, product_ideas: c.insights.product_ideas })}${amazon.promptBlock(c.amazon_insights) ? '\n' + amazon.promptBlock(c.amazon_insights) : ''}`).join('\n\n');
          const q = `Category: ${CATEGORY[category] || category}. Earth Breeze does NOT sell in this category yet. Write a concept formula for the product we would launch here, not changes to an existing product. Aim it at the gaps every competitor shares (attributes where even the best competitor is weak, and complaints that recur across brands), keep what customers praise in the leaders, and fit Earth Breeze's eco, plastic-free, low-tox positioning. In current_formula, say what (if anything) is on file in the programs below and what that means. In diagnosis, list the shared failures across competitors and their likely technical causes (name which brands). In recommendations, give the concept's formula and format choices as "change" items, most important first. Tests should prove we beat the category leader on those gaps; claims are what we could say once proven.${progs.length ? `\n\n## Our programs in this category (read their formulations, tests and lab results)\n${progs.map((g) => `- ${g.name} [id ${g.id}] · stage ${g.current_stage || '?'}${g.program_type ? ` · ${g.program_type}` : ''}${g.description ? `: ${String(g.description).slice(0, 400)}` : ''}`).join('\n')}` : '\n\nNo programs are linked to this category yet.'}
\n## Competitors (public evidence only)\n${compBlock.slice(0, 50000)}${oppsRun?.result ? `\n\n## Category opportunities\n${JSON.stringify({ summary: oppsRun.result.summary, matrix: oppsRun.result.matrix, opportunities: (oppsRun.result.opportunities || []).map((o) => ({ title: o.title, type: o.type, insight: o.insight, brief: o.brief })) }).slice(0, 15000)}` : ''}`;
          run = await runAdvisor({ ...base, mode: 'chemist', task: 'review_formula', question: q.slice(0, 70000), program_id: progIds[0] || undefined, resultSchema: SCHEMAS.formula, maxSearch: 3, maxFetch: 2 });
          if (!run.result) throw new Error('The concept formula did not finish. Try again.');
          result = { ...run.result, scope: 'concept', product_ids: compsReady.map((p) => p.id), program_ids: progIds };
        } else {
        const statRows = (await db.get(`/plm_review_product_stats?select=*&product_id=in.(${ours.map((p) => p.id).join(',')})`).catch(() => [])) || [];
        const sm = Object.fromEntries(statRows.map((x) => [x.product_id, x]));
        const links = (await db.get(`/plm_program_review_links?select=program_id,product_id&product_id=in.(${ours.map((p) => p.id).join(',')})`).catch(() => [])) || [];
        const progIds = [...new Set([...ours.map((p) => p.program_id), ...links.map((l) => l.program_id)].filter(Boolean))];
        const oppsRun = (await db.get(`/plm_agent_runs?kind=eq.review_opps&status=eq.done&input->>category=eq.${encodeURIComponent(category)}&select=result&order=created_at.desc&limit=1`).catch(() => []))?.[0];
        const prodBlock = ours.map((p) => { const st = sm[p.id] || {}; const ins = p.insights;
          return `## OURS ${p.name} [id ${p.id}]${p.published_rating ? ` · retailer ${p.published_rating}★ (${p.published_count})` : ''}${st.unpub_n ? ` · ${st.unpub_n} unpublished reviews; published ${st.avg_rating}★ vs all ${st.all_avg}★` : ''}
${JSON.stringify({ summary: ins.summary, attributes: ins.attributes, complaints: (ins.complaints || []).slice(0, 5), praise: (ins.praise || []).slice(0, 3), unmet_needs: ins.unmet_needs, product_ideas: ins.product_ideas })}${amazon.promptBlock(p.amazon_insights) ? '\n' + amazon.promptBlock(p.amazon_insights) : ''}${survey.promptBlock(p.surveys) ? '\n' + survey.promptBlock(p.surveys) : ''}`; }).join('\n\n');
        const comps = all.filter((p) => !p.is_ours && p.insights).map((c) => `- ${c.brand || ''} ${c.name}${c.published_rating ? ` (${c.published_rating}★)` : ''}: ${c.insights.summary || ''}`).join('\n');
        const q = `Category: ${CATEGORY[category] || category}. Write recommendations for our whole range here, not one product: what every product in the range should change (shared base, process or format), then where each product should differ and why. Use the product ids below for product-specific changes (put them in the change text by name).${progIds.length ? ` Linked program ids: ${progIds.join(', ')} (read their formulations and tests).` : ' No programs are linked.'}
\n${prodBlock.slice(0, 40000)}\n\n## Competitors\n${comps || '(none read)'}${oppsRun?.result ? `\n\n## Category opportunities\n${JSON.stringify({ summary: oppsRun.result.summary, opportunities: (oppsRun.result.opportunities || []).map((o) => ({ title: o.title, type: o.type, insight: o.insight, brief: o.brief })) })}` : ''}`;
        run = await runAdvisor({ ...base, mode: 'chemist', task: 'review_formula', question: q.slice(0, 70000), program_id: progIds[0] || undefined, resultSchema: SCHEMAS.formula, maxSearch: 3, maxFetch: 2 });
        if (!run.result) throw new Error('The formula recommendations did not finish. Try again.');
        result = { ...run.result, scope: 'category', product_ids: ours.map((p) => p.id), program_ids: progIds };
        }
      } else {
        const prods = await db.get(`/plm_review_products?category=eq.${encodeURIComponent(category)}&select=id,name,brand,is_ours,insights,amazon_insights,surveys,published_rating,published_count,price_note&order=is_ours.desc`);
        const ready = (prods || []).filter((p) => p.insights);
        if (ready.length < 2) throw new Error('Analyse at least two products in this category first (ideally ours and a few competitors).');
        const evStats = Object.fromEntries((((await db.get(`/plm_review_product_stats?select=*&product_id=in.(${ready.map((p) => p.id).join(',')})`).catch(() => [])) || [])).map((x) => [x.product_id, x]));
        const evidence = (p) => { const st = evStats[p.id] || {}; const pub = Math.max(0, (st.n || 0) - (st.cx_n || 0) - (st.unpub_n || 0));
          return [`${pub} public reviews/quotes`, st.unpub_n ? `${st.unpub_n} unpublished reviews (ours only)` : null, st.cx_n ? `${st.cx_n} support tickets (ours only)` : null, p.amazon_insights ? 'Amazon review topics' : null].filter(Boolean).join(', '); };
        const block = ready.map((p) => `## ${p.is_ours ? 'OURS ' : ''}${p.brand ? p.brand + ' ' : ''}${p.name} [id ${p.id}]${p.published_rating ? ` · ${p.published_rating}★ (${p.published_count} reviews)` : ''}${p.price_note ? ` · ${p.price_note}` : ''}\nEvidence: ${evidence(p)}\n${JSON.stringify({ summary: p.insights.summary, attributes: p.insights.attributes, complaints: (p.insights.complaints || []).slice(0, 6), praise: (p.insights.praise || []).slice(0, 5), unmet_needs: p.insights.unmet_needs, product_ideas: p.insights.product_ideas, ...(p.amazon_insights ? { amazon_topics: amazonSummary(p.amazon_insights) } : {}), ...(p.surveys?.length ? { customer_surveys: survey.summary(p.surveys) } : {}) })}`).join('\n\n');
        run = await runAdvisor({ ...base, mode: 'chemist', task: 'review_opps', question: `Category: ${CATEGORY[category] || category}. ${ready.length} products with read-outs. Compare like with like: our read-outs include support tickets and reviews our moderation rejected, while competitors' cover only what the public can see (and they moderate their own sites). When you score the matrix, judge every product on public evidence (published reviews, Amazon topics and quotes, other retailers, forums), and put what our tickets and unpublished reviews add in the matrix note and the opportunities, not the score. Say in the summary where the evidence is uneven (e.g. a competitor with no Amazon topics and a handful of quotes).${ready.some((p) => p.amazon_insights) ? ' Where a product has amazon_topics, those are Amazon\'s own analysis of hundreds to thousands of its Amazon reviews (share = % of complaining or praising reviews raising the topic; impact = effect on the star rating). Compare them across brands: where every brand is weak is an opening, and where a competitor is praised for something we are criticised for is a fix to make.' : ''}${ready.some((p) => p.surveys?.length) ? ' Where a product has customer_surveys, those are structured answers from customers we asked: satisfaction and repurchase (top-2 box %), NPS, satisfaction by aspect, how often each problem happened, and answers to concept questions (e.g. which new variants they would add to cart). Use them to size problems and test ideas, say the base size, and respect any screener (it limits who the answers represent).' : ''}\n\n${block.slice(0, 90000)}`, resultSchema: SCHEMAS.opps, maxSearch: 0, maxFetch: 0 });
        if (!run.result) throw new Error('The opportunity scan did not finish. Try again.');
        result = { ...run.result, products: ready.map((p) => ({ id: p.id, name: p.name, brand: p.brand, is_ours: p.is_ours })) };
      }

      const done = { status: 'done', result, model: run?.model || null, usage: run?.usage || null, finished_at: new Date().toISOString() };
      const saved = runId ? await db.update('plm_agent_runs', `id=eq.${runId}`, done).catch(() => null) : null;
      return res.json({ success: true, run: (saved && saved[0]) || { id: runId, ...done } });
    } catch (e) {
      console.error('[plm-reviews]', e?.status || '', e?.message);
      if (who?.db && runId) await who.db.update('plm_agent_runs', `id=eq.${runId}`, { status: 'failed', error: String(e?.message || e).slice(0, 500), finished_at: new Date().toISOString() }).catch(() => {});
      return res.status(e?.status && e.status < 500 ? e.status : 200).json({ success: false, error: e?.message || String(e), code: e?.code || undefined });
    }
  });
};

module.exports._internal = { cardFromAmazon, isPlaceholder, excludeMatcher, SCHEMAS, sampleReviews, srcFromUrl, ATTRS, CATEGORY, bvMeta, bvRow };
