// Gorgias support tickets -> PLM review signals.
//
// One run (time-boxed, safe to repeat):
//   1. read new customer messages and satisfaction surveys (newest first, down to
//      what the last run already saw), then keep walking back through history
//      until the backfill window (GORGIAS_BACKFILL_DAYS, default 365) is covered
//   2. classify pending tickets with a small model: product feedback or not,
//      category, product, issue, sentiment, a one-line summary and a short quote
//   3. match product feedback to our product cards (by category, then name) and
//      publish it to plm_reviews as source 'cx'
// Only customer messages are kept (first 4 per ticket, redacted). Agent replies,
// names, emails and addresses are never stored.
//
// Needs GORGIAS_API_KEY (Secret Manager: gorgias-api-key), GORGIAS_DOMAIN
// (the <name> in <name>.gorgias.com) and GORGIAS_EMAIL (the user the key belongs to).
const { makeClient } = require('./advisor/engine');

const SOURCE = 'gorgias';
const CATS = ['laundry_sheets', 'dish_tabs', 'stain_remover', 'toilet', 'multi_surface', 'scent_booster', 'other'];
const ISSUES = ['cleaning', 'stain_removal', 'dissolving', 'residue', 'scent', 'skin_sensitivity', 'fabric_care', 'ease_of_use', 'packaging', 'value', 'eco', 'consistency', 'subscription_shipping', 'other'];
const MODELS = (process.env.PLM_SUPPORT_MODELS || 'claude-haiku-5-5,claude-haiku-4-5').split(',').map((x) => x.trim()).filter(Boolean);

function config() {
  const key = (process.env.GORGIAS_API_KEY || '').trim();
  const domain = (process.env.GORGIAS_DOMAIN || '').trim().replace(/^https?:\/\//, '').replace(/\.gorgias\.com.*$/, '');
  const email = (process.env.GORGIAS_EMAIL || '').trim();
  if (!key || !domain || !email) return null;
  return { base: `https://${domain}.gorgias.com/api`, appBase: `https://${domain}.gorgias.com/app/ticket/`, auth: 'Basic ' + Buffer.from(`${email}:${key}`).toString('base64') };
}

// Strip contact details and anything that looks like a card or account number.
// Postgres jsonb refuses NUL characters and half an emoji (a lone surrogate, which a
// cut at a fixed length can leave), so clean every string we store.
function safe(t, max) {
  let v = String(t || '').replace(/\u0000/g, '');
  if (max && v.length > max) v = v.slice(0, max);
  return v.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
}

function redact(t) {
  return String(t || '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
    .replace(/(\+?\d[\d\s().-]{8,}\d)/g, '[phone]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Gorgias rate-limits the whole account (40 requests / 20 s for API keys, shared
// with every other integration). Pace ourselves to at most half of that, slow
// down further when the account is busy, and on 429 wait as told. Running out of
// time is not an error: the run stops and the next one carries on.
const pace = { next: 0, calls: 0, limited: 0 };
const MIN_GAP_MS = parseInt(process.env.GORGIAS_MIN_GAP_MS || '1000', 10);
function budgetStop(msg) { return Object.assign(new Error(msg), { budget: true }); }
async function gget(cfg, path, fetchImpl, deadline) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const waitPace = pace.next - Date.now();
    if (waitPace > 0) { if (Date.now() + waitPace > deadline) throw budgetStop('out of time'); await sleep(waitPace); }
    const r = await fetchImpl(cfg.base + path, { headers: { Authorization: cfg.auth, Accept: 'application/json' } });
    pace.calls++;
    const used = String(r.headers?.get?.('x-gorgias-account-api-call-limit') || '').split('/').map(Number);
    const busy = used.length === 2 && used[1] ? used[0] / used[1] : 0;
    pace.next = Date.now() + (busy > 0.75 ? MIN_GAP_MS * 4 : busy > 0.5 ? MIN_GAP_MS * 2 : MIN_GAP_MS);
    if (r.status === 429) {
      pace.limited++;
      const ra = parseFloat(r.headers?.get?.('retry-after'));
      const wait = Math.min(60000, Math.max(2000, (Number.isFinite(ra) ? ra * 1000 : 0), 2000 * 2 ** Math.min(attempt, 4)));
      pace.next = Date.now() + wait;
      if (Date.now() + wait > deadline) throw budgetStop('rate limited');
      await sleep(wait); continue;
    }
    if (r.status === 401 || r.status === 403) throw new Error(`Gorgias refused the API key (${r.status}). Check GORGIAS_EMAIL matches the user who created the key.`);
    if (!r.ok) throw new Error(`Gorgias ${path.split('?')[0]}: HTTP ${r.status}`);
    return r.json();
  }
  throw budgetStop('rate limited');
}

// Walk a list newest-first from `cursor`, handing each page to onPage, until an
// item at or before stopAt, the end of the list, or the deadline.
async function walk(cfg, kind, { cursor, stopAt, deadline, fetchImpl, onPage }) {
  let pages = 0; let maxAt = null;
  while (Date.now() < deadline) {
    const qs = `limit=100&order_by=created_datetime:desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    let j;
    try { j = await gget(cfg, `/${kind}?${qs}`, fetchImpl, deadline); } catch (e) { if (e.budget) return { done: false, cursor, pages, maxAt }; throw e; }
    const items = j.data || [];
    const keep = []; let hitStop = false;
    for (const it of items) {
      const at = it.created_datetime;
      if (stopAt && at && at <= stopAt) { hitStop = true; break; }
      if (at && (!maxAt || at > maxAt)) maxAt = at;
      keep.push(it);
    }
    if (keep.length) await onPage(keep);
    pages++;
    const next = j.meta?.next_cursor || null;
    if (hitStop || !next || !items.length) return { done: true, cursor: null, pages, maxAt };
    cursor = next;
  }
  return { done: false, cursor, pages, maxAt };
}

async function saveMessages(pool, orgId, items) {
  const byTicket = new Map();
  for (const m of items) {
    if (m.from_agent || !m.ticket_id) continue;
    const text = safe(redact(m.stripped_text || m.body_text || ''), 800);
    if (!text) continue;
    const t = byTicket.get(m.ticket_id) || { ticket_id: m.ticket_id, at: m.created_datetime, channel: m.channel || null, msgs: [] };
    if (m.created_datetime < t.at) t.at = m.created_datetime;
    t.msgs.push({ id: String(m.id), at: m.created_datetime, text });
    byTicket.set(m.ticket_id, t);
  }
  if (!byTicket.size) return 0;
  await pool.query(
    `INSERT INTO plm_support_tickets AS t (org_id, source, ticket_id, first_at, channel, msgs)
     SELECT $1, $2, (x->>'ticket_id')::bigint, (x->>'at')::timestamptz, x->>'channel', plm_merge_msgs('[]', x->'msgs')
       FROM jsonb_array_elements($3::jsonb) x
     ON CONFLICT (org_id, source, ticket_id) DO UPDATE SET
       msgs = plm_merge_msgs(t.msgs, EXCLUDED.msgs),
       first_at = LEAST(t.first_at, EXCLUDED.first_at),
       channel = coalesce(t.channel, EXCLUDED.channel),
       status = CASE WHEN plm_merge_msgs(t.msgs, EXCLUDED.msgs) IS DISTINCT FROM t.msgs THEN 'pending' ELSE t.status END,
       updated_at = now()`,
    [orgId, SOURCE, JSON.stringify([...byTicket.values()])]);
  return byTicket.size;
}

async function saveSurveys(pool, orgId, items) {
  const rows = items.filter((s) => s.ticket_id && s.score != null)
    .map((s) => ({ ticket_id: s.ticket_id, at: s.scored_datetime || s.created_datetime, score: s.score, comment: safe(redact(s.body_text || ''), 800) || null }));
  const uniq = [...new Map(rows.map((r) => [r.ticket_id, r])).values()];
  if (!uniq.length) return 0;
  await pool.query(
    `INSERT INTO plm_support_tickets AS t (org_id, source, ticket_id, first_at, csat_score, csat_comment)
     SELECT $1, $2, (x->>'ticket_id')::bigint, (x->>'at')::timestamptz, (x->>'score')::int, x->>'comment'
       FROM jsonb_array_elements($3::jsonb) x
     ON CONFLICT (org_id, source, ticket_id) DO UPDATE SET
       csat_score = EXCLUDED.csat_score, csat_comment = EXCLUDED.csat_comment,
       status = CASE WHEN EXCLUDED.csat_comment IS DISTINCT FROM t.csat_comment THEN 'pending' ELSE t.status END,
       updated_at = now()`,
    [orgId, SOURCE, JSON.stringify(uniq)]);
  return uniq.length;
}

const CLASSIFY_TOOL = {
  name: 'submit_tickets',
  description: 'Submit one classification per ticket.',
  input_schema: { type: 'object', properties: { tickets: { type: 'array', items: { type: 'object', properties: {
    i: { type: 'integer' },
    product_feedback: { type: 'boolean' },
    category: { type: ['string', 'null'], enum: [...CATS, null] },
    product: { type: ['string', 'null'] },
    issue: { type: ['string', 'null'], enum: [...ISSUES, null] },
    sentiment: { type: ['string', 'null'], enum: ['negative', 'mixed', 'positive', null] },
    summary: { type: ['string', 'null'] },
    quote: { type: ['string', 'null'] },
  }, required: ['i', 'product_feedback'] } } }, required: ['tickets'] },
};

function classifyPrompt(products) {
  return `You sort Earth Breeze customer-support tickets for the product team. Earth Breeze sells eco-friendly cleaning products, mostly by subscription: laundry detergent sheets, dishwasher tablets, stain remover, toilet bowl tablets, multi-surface cleaner and scent boosters.
${products.length ? `Our products being tracked: ${products.join('; ')}.\n` : ''}
For each ticket decide product_feedback: true only when the customer says something about how a product performs or what it is like: cleaning, stains, dissolving, residue, scent, skin or allergy reactions, effect on fabrics or machines, ease of use, the pack or product arriving damaged or leaking, value for money, eco credentials, batch inconsistency. A cancellation or refund request counts when the reason given is the product. Shipping delays, tracking, billing, address changes, discount codes, account access and plain subscription changes are not product feedback. Nor is anything about how the subscription runs: too much product arriving, shipments too often, being signed up or charged unexpectedly, or cancelling because they have enough. Those are about the subscription, not the product, even when the customer names the product.
When product_feedback is true also give:
- category: one of ${CATS.join(', ')}
- product: the product as the customer names it (e.g. "Fresh Scent laundry sheets"), short
- issue: the main topic, one of ${ISSUES.join(', ')}
- sentiment: negative, mixed or positive
- summary: one line, max 25 words, in plain words, no names, emails, addresses or order numbers
- quote: up to 200 characters copied from the customer's own words that best show the point, with any personal details removed
When it is false, give only i and product_feedback. Classify every ticket you are given, then call submit_tickets once.`;
}

function ticketText(t) {
  const msgs = (t.msgs || []).map((m) => m.text).join('\n---\n');
  const csat = t.csat_score != null ? `\n[satisfaction survey: ${t.csat_score}/5${t.csat_comment ? ` "${t.csat_comment}"` : ''}]` : '';
  return (msgs + csat).slice(0, 2500);
}

async function classifyBatch(client, rows, products) {
  const body = rows.map((t, i) => `<ticket i="${i}" channel="${t.channel || ''}">\n${ticketText(t)}\n</ticket>`).join('\n');
  let lastErr;
  for (const model of MODELS) {
    try {
      const r = await client.messages.create({
        model, max_tokens: 6000, system: classifyPrompt(products),
        tools: [CLASSIFY_TOOL], tool_choice: { type: 'tool', name: 'submit_tickets' },
        messages: [{ role: 'user', content: body }],
      });
      const use = (r.content || []).find((c) => c.type === 'tool_use');
      // The model sometimes sends the array (or its items) as JSON text; accept both.
      const parse = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } };
      const raw = parse(use?.input?.tickets); const out = (Array.isArray(raw) ? raw : []).map(parse).filter((x) => x && typeof x === 'object');
      return { model, out, usage: r.usage || {} };
    } catch (e) {
      lastErr = e;
      if (!(e?.status === 404 || /model/i.test(e?.message || ''))) throw e;
    }
  }
  throw lastErr;
}

async function classifyPending(pool, orgId, { client, deadline, maxTickets }) {
  const prods = (await pool.query(`SELECT name FROM plm_review_products WHERE org_id = $1 AND is_ours ORDER BY name`, [orgId])).rows.map((r) => r.name);
  const usage = { input_tokens: 0, output_tokens: 0 };
  let done = 0; let feedback = 0; let model = null;
  while (done < maxTickets && Date.now() < deadline - 15000) {
    const { rows } = await pool.query(
      `SELECT ticket_id, channel, msgs, csat_score, csat_comment FROM plm_support_tickets
        WHERE org_id = $1 AND source = $2 AND (status IN ('pending', 'recheck') OR (status = 'error' AND classified_at < now() - interval '1 day'))
        ORDER BY (status = 'recheck') DESC, first_at DESC NULLS LAST LIMIT 20`, [orgId, SOURCE]);
    if (!rows.length) break;
    const empty = rows.filter((t) => !ticketText(t).trim());
    const todo = rows.filter((t) => ticketText(t).trim());
    const results = empty.map((t) => ({ ticket_id: t.ticket_id, product_feedback: false }));
    if (todo.length) {
      const r = await classifyBatch(client, todo, prods);
      model = r.model; usage.input_tokens += r.usage.input_tokens || 0; usage.output_tokens += r.usage.output_tokens || 0;
      const byI = new Map(r.out.map((x) => [x.i, x]));
      todo.forEach((t, i) => {
        const x = byI.get(i);
        if (!x) { results.push({ ticket_id: t.ticket_id, error: true }); return; }
        const fb = !!x.product_feedback;
        results.push({ ticket_id: t.ticket_id, product_feedback: fb,
          category: fb && CATS.includes(x.category) ? x.category : null, product: fb ? safe(x.product, 120) || null : null,
          issue: fb && ISSUES.includes(x.issue) ? x.issue : (fb ? 'other' : null), sentiment: fb ? x.sentiment || null : null,
          summary: fb ? safe(redact(x.summary || ''), 300) || null : null, quote: fb ? safe(redact(x.quote || ''), 300) || null : null });
      });
    }
    await pool.query(
      `UPDATE plm_support_tickets t SET
         status = CASE WHEN (x->>'error')::boolean THEN 'error' ELSE 'done' END,
         product_feedback = (x->>'product_feedback')::boolean, category = x->>'category', product = x->>'product',
         issue = x->>'issue', sentiment = x->>'sentiment', summary = x->>'summary', quote = x->>'quote',
         classified_at = now(), updated_at = now()
        FROM jsonb_array_elements($3::jsonb) x
       WHERE t.org_id = $1 AND t.source = $2 AND t.ticket_id = (x->>'ticket_id')::bigint`,
      [orgId, SOURCE, JSON.stringify(results.map((r) => ({ ...r, error: !!r.error })))]);
    done += rows.length; feedback += results.filter((r) => r.product_feedback).length;
  }
  return { classified: done, product_feedback: feedback, model, usage };
}

// Match product feedback to one of our cards. A ticket only lands on a card when
// it is about that product: the customer has to name it. Brand-level tickets
// (no product named, just "Earth Breeze" or "your products") and subscription or
// shipping complaints stay off every card.
//  - named categories: the product named must use the category's own words
//    ("sheets", "dishwasher tabs") or share a word with the card's name
//    ("Fragrance Free"), and must not point at something else ("dryer sheets");
//  - 'other' is a catch-all (products we don't track), so there the product
//    named must share a distinctive word with the card and have none that points
//    elsewhere ("coffee machine cleaner" is not the washing machine cleaner).
const BRAND = new Set(['the', 'and', 'for', 'with', 'your', 'our', 'their', 'all', 'any', 'earth', 'breeze', 'product', 'products',
  'item', 'items', 'stuff', 'order', 'orders', 'subscription', 'subscriptions', 'box', 'boxes', 'pack', 'packs', 'bag', 'bags']);
const STOP = new Set([...BRAND, 'supply', 'year', 'month', 'months', 'count', 'tablet', 'tablets', 'tabs', 'tab',
  'fragrance', 'free', 'unscented', 'scent', 'scented', 'fresh', 'original', 'new', 'old', 'version', 'laundry']);
const SYN = { washer: 'washing', wash: 'washing', machines: 'machine', cleaners: 'cleaner', cleaning: 'cleaner', clean: 'cleaner',
  sheet: 'sheets', tablet: 'tablets', tab: 'tabs', pod: 'pods', stains: 'stain', toilets: 'toilet', boosters: 'booster', surfaces: 'surface' };
const CAT_WORDS = {
  laundry_sheets: ['sheets', 'detergent', 'laundry', 'strips'],
  dish_tabs: ['dish', 'dishes', 'dishwasher', 'tabs', 'tablets', 'pods'],
  stain_remover: ['stain', 'remover', 'pretreat', 'pretreater'],
  toilet: ['toilet', 'bowl'],
  multi_surface: ['surface', 'multi', 'spray', 'countertop', 'kitchen'],
  scent_booster: ['booster', 'beads', 'crystals'],
};
const CAT_NOT = { laundry_sheets: ['dryer'], dish_tabs: ['rinse'] };
function tokens(t, stop) {
  return [...new Set(String(t || '').toLowerCase().split(/[^a-z0-9]+/).map((w) => SYN[w] || w).filter((w) => w.length > 2 && !stop.has(w) && !/^\d+$/.test(w)))];
}
const words = (t) => tokens(t, STOP);
// Tickets classified before the subscription rule above: a ticket whose main
// issue isn't a product property and whose words are about the subscription
// (too much arriving, autoship, cancelling) is about the subscription.
const PRODUCT_ISSUES = new Set(['cleaning', 'stain_removal', 'dissolving', 'residue', 'scent', 'skin_sensitivity', 'fabric_care', 'packaging', 'eco', 'consistency']);
const SUBS_RX = /subscri|auto-?ship|autorenew|auto-?renew|recurring|shipments?\b|too (many|much|often|frequent)|this much|so many|stockpil|backlog|piling up|have enough|enough (left|sheets|product)|surplus|oversupp|cancel|charged|charge[sd]? me|upsell|order (became|went)|unexpected (order|charge)|signed (me )?up|frequency|less often|every (month|few)|don.?t need (any )?more|need any more|skip|pause|refund/i;
function aboutSubscription(t) {
  if (t.issue === 'subscription_shipping') return true;
  if (PRODUCT_ISSUES.has(t.issue)) return false;
  return SUBS_RX.test(`${t.summary || ''} ${t.quote || ''}`);
}
function pickCard(ticket, cards) {
  if (!ticket.product_feedback || !ticket.category || aboutSubscription(ticket)) return null;
  const named = tokens(ticket.product, BRAND);
  if (!named.length) return null; // brand-level: no product named
  const pool = cards.filter((c) => c.category === ticket.category);
  if (!pool.length) return null;
  if (ticket.category === 'other') {
    const tw = words(ticket.product);
    const ok = pool.map((c, i) => { const cw = new Set(words(c.name)); const hit = tw.filter((w) => cw.has(w)).length; return { c, i, hit, miss: tw.length - hit }; })
      .filter((x) => x.hit > 0 && x.miss === 0).sort((a, b) => b.hit - a.hit || a.i - b.i);
    return ok.length ? ok[0].c.id : null;
  }
  if ((CAT_NOT[ticket.category] || []).some((w) => named.includes(w))) return null;
  const catHit = (CAT_WORDS[ticket.category] || []).some((w) => named.includes(w));
  const scored = pool.map((c, i) => { const cw = new Set(tokens(c.name, BRAND)); return { c, i, hit: named.filter((w) => cw.has(w)).length }; })
    .sort((a, b) => b.hit - a.hit || a.i - b.i);
  if (!catHit && !scored[0].hit) return null;
  return scored[0].c.id;
}

// Match product feedback to our cards and keep plm_reviews in step.
async function publish(pool, orgId, appBase) {
  const cards = (await pool.query(
    `SELECT id, name, category FROM plm_review_products WHERE org_id = $1 AND is_ours ORDER BY created_at`, [orgId])).rows;
  const tix = (await pool.query(
    `SELECT ticket_id, product_feedback, category, product, issue, summary, quote, card_id FROM plm_support_tickets
      WHERE org_id = $1 AND source = $2 AND (product_feedback OR card_id IS NOT NULL)`, [orgId, SOURCE])).rows;
  const changes = [];
  for (const t of tix) { const card = pickCard(t, cards); if ((t.card_id || null) !== card) changes.push({ ticket_id: String(t.ticket_id), card }); }
  for (let i = 0; i < changes.length; i += 5000) {
    await pool.query(
      `UPDATE plm_support_tickets t SET card_id = (x->>'card')::uuid, updated_at = now()
         FROM jsonb_array_elements($3::jsonb) x
        WHERE t.org_id = $1 AND t.source = $2 AND t.ticket_id = (x->>'ticket_id')::bigint`,
      [orgId, SOURCE, JSON.stringify(changes.slice(i, i + 5000))]);
  }
  const m = { rowCount: changes.length };
  const del = await pool.query(
    `DELETE FROM plm_reviews r USING plm_support_tickets t
      WHERE r.org_id = $1 AND r.source = 'cx' AND r.external_id = 'gorgias-' || t.ticket_id
        AND t.org_id = $1 AND t.source = $2 AND (t.card_id IS NULL OR t.card_id <> r.product_id)`, [orgId, SOURCE]);
  const ins = await pool.query(
    `INSERT INTO plm_reviews (org_id, product_id, source, external_id, rating, title, body, reviewed_at, url)
     SELECT t.org_id, t.card_id, 'cx', 'gorgias-' || t.ticket_id, NULL,
            initcap(replace(coalesce(t.issue, 'other'), '_', ' ')) || coalesce(' · ' || t.sentiment, ''),
            coalesce(nullif(t.quote, ''), t.summary) || CASE WHEN t.quote IS NOT NULL AND t.summary IS NOT NULL THEN E'\\n(' || t.summary || ')' ELSE '' END,
            t.first_at::date, $3 || t.ticket_id
       FROM plm_support_tickets t
      WHERE t.org_id = $1 AND t.source = $2 AND t.product_feedback AND t.card_id IS NOT NULL
     ON CONFLICT (product_id, source, external_id) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body, reviewed_at = EXCLUDED.reviewed_at
       WHERE plm_reviews.title IS DISTINCT FROM EXCLUDED.title OR plm_reviews.body IS DISTINCT FROM EXCLUDED.body`, [orgId, SOURCE, appBase]);
  return { rematched: m.rowCount, published: ins.rowCount, unpublished: del.rowCount };
}

async function syncGorgias({ pool, orgId, budgetMs = 600000, maxTickets = 600, fetchImpl = fetch, anthropicFactory, now = Date.now } = {}) {
  const cfg = config();
  if (!cfg) return { skipped: 'not_connected' };
  const started = now(); const deadline = started + budgetMs;
  pace.calls = 0; pace.limited = 0;
  await pool.query(`INSERT INTO plm_sync_state (org_id, source) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [orgId, SOURCE]);
  const lock = await pool.query(
    `UPDATE plm_sync_state SET locked_until = now() + make_interval(secs => $3) WHERE org_id = $1 AND source = $2
       AND (locked_until IS NULL OR locked_until < now()) RETURNING state`, [orgId, SOURCE, Math.ceil(budgetMs / 1000) + 60]);
  if (!lock.rowCount) return { skipped: 'already_running' };
  const st = lock.rows[0].state || {};
  const out = { messages: {}, surveys: {} };
  let error = null;
  try {
    if (!st.cutoff) st.cutoff = new Date(started - (parseInt(process.env.GORGIAS_BACKFILL_DAYS || '365', 10)) * 864e5).toISOString();
    // Messages, then surveys: catch up on new items first, then continue the backfill.
    // Fetching gets at most 55% (messages) and 65% (surveys) of the run, so the
    // AI sorting always gets time.
    for (const [kind, key, save, share] of [['messages', 'msg', saveMessages, 0.55], ['satisfaction-surveys', 'csat', saveSurveys, 0.65]]) {
      const fetchBy = Math.min(deadline, started + budgetMs * share);
      const s = st[key] || (st[key] = {});
      const o = out[kind === 'messages' ? 'messages' : 'surveys'];
      let saved = 0; const onPage = async (items) => { saved += await save(pool, orgId, items); };
      if (s.newest) {
        const top = s.top || { cursor: null, stopAt: s.newest, maxAt: null };
        const r = await walk(cfg, kind, { cursor: top.cursor, stopAt: top.stopAt, deadline: fetchBy, fetchImpl, onPage });
        const maxAt = [top.maxAt, r.maxAt].filter(Boolean).sort().pop() || null;
        if (r.done) { if (maxAt) s.newest = maxAt; delete s.top; } else s.top = { cursor: r.cursor, stopAt: top.stopAt, maxAt };
        o.new_pages = r.pages;
      }
      if (!s.back_done && Date.now() < fetchBy) {
        let oldest = s.oldest || null; let newest = null;
        const r = await walk(cfg, kind, { cursor: s.back_cursor || null, stopAt: null, deadline: fetchBy, fetchImpl, onPage: async (items) => {
          const inWindow = items.filter((x) => !x.created_datetime || x.created_datetime >= st.cutoff);
          for (const x of inWindow) {
            if (x.created_datetime && (!oldest || x.created_datetime < oldest)) oldest = x.created_datetime;
            if (x.created_datetime && (!newest || x.created_datetime > newest)) newest = x.created_datetime;
          }
          await onPage(inWindow);
          if (inWindow.length < items.length) throw Object.assign(new Error('window'), { windowEnd: true });
        } }).catch((e) => { if (e.windowEnd) return { done: true, pages: null, maxAt: null }; throw e; });
        if (!s.newest && newest) s.newest = newest;
        s.oldest = oldest;
        if (r.done) { s.back_done = true; delete s.back_cursor; } else s.back_cursor = r.cursor;
        o.backfill_pages = r.pages;
      }
      o.tickets_touched = saved;
    }
    if ((process.env.ANTHROPIC_API_KEY || '').trim()) {
      out.classify = await classifyPending(pool, orgId, { client: makeClient(anthropicFactory), deadline, maxTickets });
    }
    out.publish = await publish(pool, orgId, cfg.appBase);
  } catch (e) {
    error = e?.message || String(e);
  }
  const counts = (await pool.query(
    `SELECT count(*)::int AS tickets, count(*) FILTER (WHERE status = 'pending')::int AS pending,
            count(*) FILTER (WHERE product_feedback)::int AS feedback, count(card_id)::int AS on_card
       FROM plm_support_tickets WHERE org_id = $1 AND source = $2`, [orgId, SOURCE])).rows[0];
  const result = { ...out, ...counts, backfill_done: !!(st.msg?.back_done && st.csat?.back_done), history_from: st.msg?.oldest || null, api_calls: pace.calls, rate_limited: pace.limited, error, ms: now() - started };
  await pool.query(`UPDATE plm_sync_state SET state = $3, last_result = $4, last_run_at = now(), locked_until = NULL WHERE org_id = $1 AND source = $2`,
    [orgId, SOURCE, JSON.stringify(st), JSON.stringify(result)]);
  return result;
}

module.exports = { syncGorgias, _internal: { aboutSubscription, pickCard, words, publish, classifyBatch, redact, safe, config, walk, saveMessages, ticketText, classifyPrompt, CATS, ISSUES } };
