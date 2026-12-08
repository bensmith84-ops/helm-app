// POST /plm-copilot - the PLM copilot: plans a program's next moves, drafts a new
// program from a description, and runs sourcing searches (contract manufacturers,
// raw materials, packaging). Every run is saved in plm_agent_runs (as the user, so
// row-level security applies) so results survive a reload and wait for review.
//
// Actions:
//   plan   { program_id, checklist? }                 -> { run }
//   intake { description }                            -> { run }   (brief + first moves)
//   source { program_id, kind, brief, items? }        -> { run }   kind: source_cm | source_rm | source_packaging
const { runAdvisor, resolveUserDb, makeClient, verifiedLink } = require('../lib/advisor/engine');

const arr = (items) => ({ type: 'array', items });
const s = { type: 'string' };
const MOVE_KINDS = ['source_cm', 'source_rm', 'source_packaging', 'draft_formula', 'design_experiment', 'claims_review', 'stage_readiness', 'set_launch_date', 'set_price', 'setup_claims', 'link_project', 'ask'];

const SCHEMAS = {
  plan: { type: 'object', properties: {
    headline: s,
    moves: arr({ type: 'object', properties: { kind: { type: 'string', enum: MOVE_KINDS }, title: s, why: s, priority: { type: 'string', enum: ['blocker', 'gap', 'improve'] }, effort: s, cta: s, prompt: s }, required: ['kind', 'title', 'why', 'priority', 'cta'] }),
    questions: arr({ type: 'object', properties: { question: s, why: s, options: arr(s) }, required: ['question', 'options'] }),
  }, required: ['headline', 'moves'] },
  intake: { type: 'object', properties: {
    name: s, category: s, program_type: { type: 'string', enum: ['new_product', 'line_extension', 'reformulation', 'cost_reduction', 'packaging_change', 'claim_addition', 'market_expansion', 'renovation'] },
    description: s, form: s, target_consumer: s, markets: arr(s), channels: arr(s),
    target_unit_price: { type: 'number' }, price_note: s, target_gross_margin_pct: { type: 'number' }, target_launch_date: s, launch_note: s,
    desired_claims: arr(s),
    benchmarks: arr({ type: 'object', properties: { name: s, price: s, pack: s, url: s, note: s }, required: ['name', 'url'] }),
    regulatory_notes: arr({ type: 'object', properties: { note: s, url: s }, required: ['note'] }),
    open_questions: arr(s),
    first_moves: arr({ type: 'string', enum: ['source_cm', 'draft_formula', 'setup_claims', 'benchmark', 'link_project'] }),
  }, required: ['name', 'description', 'desired_claims'] },
  source: { type: 'object', properties: {
    results: arr({ type: 'object', properties: {
      for_item: s, supplier_name: s, website: s, location: s, offering: s, fit_score: { type: 'number' }, why: s,
      certifications: arr(s), moq_note: s, price_note: s, risks: s, source_url: s,
    }, required: ['supplier_name', 'fit_score', 'why', 'source_url'] }),
    notes: s,
  }, required: ['results'] },
};

const KIND_TITLE = { source_cm: 'Find contract manufacturers', source_rm: 'Source raw materials', source_packaging: 'Find packaging suppliers' };

function briefText(brief) {
  return Object.entries(brief || {}).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `- ${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\n');
}

module.exports = function mount(app, { pool, anthropicFactory, verifyFirebase, fetchImpl = fetch } = {}) {
  const verifyFb = verifyFirebase || ((t) => require('firebase-admin').auth().verifyIdToken(t));

  app.post('/plm-copilot', async (req, res) => {
    const started = Date.now();
    let who = null; let runId = null;
    try {
      if (!(process.env.ANTHROPIC_API_KEY || '').trim()) return res.json({ success: false, error: 'ANTHROPIC_API_KEY not set' });
      who = await resolveUserDb(req, { pool, verifyFirebase: verifyFb, fetchImpl });
      if (who.error) return res.status(who.error[0]).json({ success: false, error: who.error[1] });
      const body = req.body || {};
      const action = body.action;
      const client = makeClient(anthropicFactory);
      const base = { client, db: who.db, userId: who.userId, orgId: who.orgId, allowWrites: false };

      const kind = action === 'source' ? (KIND_TITLE[body.kind] ? body.kind : 'source_cm') : action;
      if (!['plan', 'intake', 'source_cm', 'source_rm', 'source_packaging'].includes(kind)) return res.status(400).json({ success: false, error: 'Unknown action' });
      if (kind !== 'intake' && !body.program_id) return res.status(400).json({ success: false, error: 'program_id required' });
      if (kind === 'intake' && !String(body.description || '').trim()) return res.status(400).json({ success: false, error: 'Describe the product first' });

      const title = kind === 'plan' ? 'Copilot plan' : kind === 'intake' ? 'New program brief' : KIND_TITLE[kind];
      const row = await who.db.insert('plm_agent_runs', { org_id: who.orgId, program_id: body.program_id || null, kind, title, status: 'running', input: { brief: body.brief || null, items: body.items || null, description: body.description || null }, created_by: who.userId });
      runId = row?.id;

      let run; let result;
      if (kind === 'plan') {
        // Questions shrink each time the team answers (3, then 1, then none), so the
        // plan settles into moves instead of asking forever.
        const rounds = Math.max(0, parseInt(body.rounds, 10) || 0);
        const maxQ = rounds >= 2 ? 0 : rounds === 1 ? 1 : 3;
        const q = `Plan the next moves for program ${body.program_id}.${body.checklist ? `\n\nGate checklist computed from Helm data:\n${String(body.checklist).slice(0, 4000)}` : ''}\n\n${maxQ === 0 ? `The team has already answered questions ${rounds} times. Ask no more questions (questions: []). Where something is still open, make it a move with a sensible default and say what you assumed.` : rounds ? `The team has already answered one round of questions. Ask at most 1 more, and only if a blocker move can't start without it; otherwise ask none and assume a sensible default in the moves.` : 'Ask at most 3 questions.'}`;
        run = await runAdvisor({ ...base, mode: 'chemist', task: 'copilot_plan', question: q, program_id: body.program_id, resultSchema: SCHEMAS.plan, maxSearch: 0, maxFetch: 0 });
        if (!run.result) throw new Error('The copilot did not finish its plan. Try again.');
        result = { headline: run.result.headline || '', moves: (run.result.moves || []).slice(0, 6), questions: (run.result.questions || []).slice(0, maxQ), rounds };
        // Keep the team's answers on the plan itself, so the next plan still has them
        // even if nobody stays on the page.
        if (body.answers && typeof body.answers === 'object') result.answers = Object.fromEntries(Object.entries(body.answers).slice(0, 40).map(([k, v]) => [String(k).slice(0, 400), String(v).slice(0, 1000)]));
      } else if (kind === 'intake') {
        run = await runAdvisor({ ...base, mode: 'chemist', task: 'intake', question: `Product description from the team:\n"""${String(body.description).slice(0, 2000)}"""`, resultSchema: SCHEMAS.intake, maxSearch: 6, maxFetch: 4 });
        if (!run.result) throw new Error('The brief did not finish. Try again.');
        const r = run.result;
        result = { ...r,
          benchmarks: (r.benchmarks || []).map((b) => ({ ...b, url: verifiedLink(b.url, run) })).filter((b) => b.url),
          regulatory_notes: (r.regulatory_notes || []).map((n) => ({ ...n, url: n.url ? verifiedLink(n.url, run) : null })) };
      } else {
        const items = Array.isArray(body.items) ? body.items.slice(0, 12) : [];
        const q = [
          `${KIND_TITLE[kind]} for program ${body.program_id}.`,
          'Brief:', briefText(body.brief) || '- (see program data)',
          items.length ? `\nIngredients to source:\n${items.map((i) => `- ${i.name}${i.function ? ` (${i.function})` : ''}${i.pct != null ? ` at ${i.pct}%` : ''}`).join('\n')}` : '',
        ].join('\n');
        run = await runAdvisor({ ...base, mode: 'sourcing', task: kind, question: q, program_id: body.program_id, resultSchema: SCHEMAS.source });
        const list = Array.isArray(run.result?.results) ? run.result.results : [];
        const results = []; let dropped = 0;
        for (const x of list) {
          const src = verifiedLink(x.source_url, run);
          if (!src) { dropped++; continue; }
          results.push({ ...x, source_url: src, website: verifiedLink(x.website, run) || null, fit_score: Math.max(0, Math.min(100, Math.round(Number(x.fit_score) || 0))) });
        }
        results.sort((a, b) => b.fit_score - a.fit_score);
        result = { results, notes: run.result?.notes || null, dropped_unverified: dropped, sources: run.sources.slice(0, 30) };
      }

      const done = { status: 'done', result, model: run.model, usage: run.usage, finished_at: new Date().toISOString() };
      const saved = runId ? (await who.db.update('plm_agent_runs', `id=eq.${runId}`, done).catch(() => null)) : null;
      return res.json({ success: true, run: (saved && saved[0]) || { id: runId, kind, title, ...done }, duration_ms: Date.now() - started });
    } catch (e) {
      console.error('[plm-copilot]', e?.status || '', e?.message);
      if (who?.db && runId) await who.db.update('plm_agent_runs', `id=eq.${runId}`, { status: 'failed', error: String(e?.message || e).slice(0, 500), finished_at: new Date().toISOString() }).catch(() => {});
      return res.json({ success: false, error: e?.message || String(e), run_id: runId });
    }
  });
};

module.exports._internal = { SCHEMAS, briefText };
