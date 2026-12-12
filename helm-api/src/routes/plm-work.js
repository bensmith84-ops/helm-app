// POST /plm-work - the work behind a PLM program: its linked project, stage
// checklist and suggested tasks. Runs as the user (RLS applies).
//
// Actions:
//   ensure_project { program_id, apply_template? } -> the program's project, created (with the stage checklist) if missing
//   backfill       {}                              -> ensure_project for every in-flight program without a project
//   scan           { program_id }                  -> suggestions from artwork, issues and failed tests (no AI)
//   gate           { program_id, blockers, gate_id? } -> suggestions from a gate review's blockers
//   suggest_ai     { program_id }                  -> Copilot proposes tasks from the program's data
//   accept         { ids, edits? }                 -> turn suggestions into tasks in the program's project
//   dismiss        { ids }
//   add_task       { program_id, title, role?, stage?, priority?, due_date?, assignee_id?, description?, source? }
//   replan         { program_id, mode: fit|move_launch } -> fit open checklist dates before launch, or move launch after the plan
//   brief          { program_id }                  -> AI share-out summary of the program (saved as a program_brief run)
const T = require('../lib/plm-templates');
const { runAdvisor, resolveUserDb, makeClient } = require('../lib/advisor/engine');

const enc = encodeURIComponent;
const PRIORITIES = ['urgent', 'high', 'medium', 'low', 'none'];
const s = { type: 'string' };
const AI_SCHEMA = { type: 'object', properties: { tasks: { type: 'array', items: { type: 'object', properties: {
  title: s, description: s, why: s,
  role: { type: 'string', enum: Object.keys(T.ROLES) }, stage: { type: 'string', enum: T.STAGE_KEYS },
  priority: { type: 'string', enum: ['urgent', 'high', 'medium', 'low'] }, due_in_days: { type: 'number' },
}, required: ['title', 'role', 'priority'] } } }, required: ['tasks'] };

const BRIEF_SCHEMA = { type: 'object', properties: {
  headline: s, what: s, why: s, who_for: s,
  how_we_win: { type: 'array', items: { type: 'object', properties: { point: s, evidence: s }, required: ['point'] } },
  success: { type: 'array', items: s },
  plan_summary: s,
  next_steps: { type: 'array', items: { type: 'object', properties: { step: s, owner_role: s, by: s }, required: ['step'] } },
  risks: { type: 'array', items: { type: 'object', properties: { risk: s, mitigation: s }, required: ['risk'] } },
  asks: { type: 'array', items: s },
  open_questions: { type: 'array', items: s },
}, required: ['headline', 'what', 'why'] };

async function owners(db, orgId) {
  const rows = await db.get(`/plm_role_owners?org_id=eq.${enc(orgId)}&select=role,user_id`).catch(() => []);
  return Object.fromEntries((rows || []).map((r) => [r.role, r.user_id]));
}
async function getProgram(db, id) {
  return (await db.get(`/plm_programs?id=eq.${enc(id)}&deleted_at=is.null&select=*`))?.[0] || null;
}
async function linkedProjects(db, programId) {
  return (await db.get(`/projects?plm_program_id=eq.${enc(programId)}&deleted_at=is.null&select=id,name,metadata,created_at&order=created_at.asc`)) || [];
}
async function sectionFor(db, who, projectId, stage, cache) {
  const name = T.STAGE_LABEL[stage] || T.STAGE_LABEL.development;
  if (!cache.list) cache.list = (await db.get(`/sections?project_id=eq.${enc(projectId)}&select=id,name,sort_order`)) || [];
  let sec = cache.list.find((x) => x.name === name);
  if (!sec) {
    const order = T.STAGE_KEYS.indexOf(stage);
    sec = await db.insert('sections', { org_id: who.orgId, project_id: projectId, name, sort_order: order < 0 ? 99 : order });
    cache.list.push(sec);
  }
  return sec;
}

async function ensureProject(db, who, program, { applyTemplate = false } = {}) {
  const own = await owners(db, who.orgId);
  let [project] = await linkedProjects(db, program.id);
  let created = false;
  if (!project) {
    project = await db.insert('projects', {
      org_id: who.orgId, name: `${program.name} · product plan`, description: `Tasks for the ${program.name} PLM program, by stage.`,
      status: 'active', color: '#0ea5e9', visibility: 'public', owner_id: who.userId, created_by: who.userId,
      plm_program_id: program.id, objective_id: program.objective_id || null, metadata: { plm_template: true },
    });
    created = true;
    const members = [...new Set([who.userId, ...Object.values(own)].filter(Boolean))];
    for (const uid of members) await db.insert('project_members', { project_id: project.id, user_id: uid, role: uid === who.userId ? 'owner' : 'member' }).catch(() => null);
  }
  if (!created && !applyTemplate) return { project_id: project.id, created: false, tasks: 0 };
  const { sections, tasks } = T.buildChecklist(program, { owners: own });
  const cache = {};
  const have = new Set(((await db.get(`/tasks?project_id=eq.${enc(project.id)}&deleted_at=is.null&select=title`)) || []).map((t) => t.title.trim().toLowerCase()));
  for (const sec of sections) await sectionFor(db, who, project.id, sec.key, cache);
  const rows = [];
  for (const t of tasks) {
    if (have.has(t.title.toLowerCase())) continue;
    const sec = await sectionFor(db, who, project.id, t.stage, cache);
    rows.push({ org_id: who.orgId, project_id: project.id, section_id: sec.id, title: t.title, description: '', status: 'todo', priority: t.priority, due_date: t.due_date, assignee_id: t.assignee_id, sort_order: t.sort_order, created_by: who.userId, metadata: t.metadata });
  }
  if (rows.length) await db.insertMany('tasks', rows);
  await db.update('projects', `id=eq.${enc(project.id)}`, { metadata: { ...(project.metadata || {}), plm_template: true } }).catch(() => null);
  return { project_id: project.id, created, tasks: rows.length };
}

async function saveSuggestions(db, who, program, list) {
  if (!list.length) return 0;
  const rows = list.map((x) => ({
    org_id: who.orgId, program_id: program.id, title: String(x.title).slice(0, 300), description: x.description || null,
    role: x.role || null, stage: x.stage || program.current_stage || null, priority: PRIORITIES.includes(x.priority) ? x.priority : 'medium',
    due_date: x.due_date || null, assignee_id: x.assignee_id || null, source: x.source || 'ai', source_ref: x.source_ref || null,
    why: x.why || null, status: 'pending', created_by: who.userId,
  }));
  const keyed = rows.filter((r) => r.source_ref); const free = rows.filter((r) => !r.source_ref);
  let n = 0;
  if (keyed.length) { const d = await db.upsertMany('plm_task_suggestions', keyed, 'program_id,source_ref'); n += Array.isArray(d) ? d.length : 0; }
  if (free.length) { const d = await db.insertMany('plm_task_suggestions', free); n += Array.isArray(d) ? d.length : 0; }
  return n;
}

async function createTask(db, who, program, t, cache) {
  const ensured = cache.project || (cache.project = await ensureProject(db, who, program));
  const stage = T.STAGE_KEYS.includes(t.stage) ? t.stage : program.current_stage || 'development';
  const sec = await sectionFor(db, who, ensured.project_id, stage, cache.sections || (cache.sections = {}));
  const own = cache.owners || (cache.owners = await owners(db, who.orgId));
  return db.insert('tasks', {
    org_id: who.orgId, project_id: ensured.project_id, section_id: sec.id, title: String(t.title).slice(0, 300), description: t.description || '',
    status: 'todo', priority: PRIORITIES.includes(t.priority) ? t.priority : 'medium', due_date: t.due_date || null,
    assignee_id: t.assignee_id || (t.role ? own[t.role] : null) || null, created_by: who.userId,
    metadata: { plm_role: t.role || null, plm_stage: stage, plm_source: t.source || 'manual', ...(t.source_ref ? { plm_source_ref: t.source_ref } : {}) },
  });
}

const ACTIONS = ['ensure_project', 'backfill', 'scan', 'gate', 'suggest_ai', 'accept', 'dismiss', 'add_task', 'brief', 'replan'];

module.exports = function mount(app, { pool, anthropicFactory, verifyFirebase, fetchImpl = fetch } = {}) {
  const verifyFb = verifyFirebase || ((t) => require('firebase-admin').auth().verifyIdToken(t));
  app.post('/plm-work', async (req, res) => {
    try {
      const who = await resolveUserDb(req, { pool, verifyFirebase: verifyFb, fetchImpl });
      if (who.error) return res.status(who.error[0]).json({ success: false, error: who.error[1] });
      const db = who.db; const body = req.body || {}; const action = body.action;
      if (!ACTIONS.includes(action)) return res.status(400).json({ success: false, error: 'Unknown action' });

      if (action === 'backfill') {
        const progs = (await db.get(`/plm_programs?org_id=eq.${enc(who.orgId)}&deleted_at=is.null&current_stage=neq.launched&select=*`)) || [];
        const linked = new Set(((await db.get(`/projects?plm_program_id=not.is.null&deleted_at=is.null&select=plm_program_id`)) || []).map((p) => p.plm_program_id));
        const todo = progs.filter((p) => !linked.has(p.id)).slice(0, 40);
        const out = [];
        for (const p of todo) { try { out.push({ program_id: p.id, ...(await ensureProject(db, who, p)) }); } catch (e) { out.push({ program_id: p.id, error: e.message }); } }
        return res.json({ success: true, created: out.filter((x) => x.created).length, results: out });
      }

      if (action === 'dismiss') {
        const ids = (body.ids || []).filter(Boolean);
        if (ids.length) await db.update('plm_task_suggestions', `id=in.(${ids.map(enc).join(',')})`, { status: 'dismissed', decided_by: who.userId, decided_at: new Date().toISOString() });
        return res.json({ success: true });
      }

      if (action === 'accept') {
        const ids = (body.ids || []).filter(Boolean);
        if (!ids.length) return res.json({ success: true, created: 0 });
        const sugg = (await db.get(`/plm_task_suggestions?id=in.(${ids.map(enc).join(',')})&status=eq.pending&select=*`)) || [];
        const caches = {}; let created = 0;
        for (const sg of sugg) {
          const program = await getProgram(db, sg.program_id); if (!program) continue;
          const cache = caches[program.id] || (caches[program.id] = {});
          const ed = (body.edits || {})[sg.id] || {};
          const task = await createTask(db, who, program, { ...sg, ...ed }, cache);
          await db.update('plm_task_suggestions', `id=eq.${enc(sg.id)}`, { status: 'accepted', task_id: task?.id || null, decided_by: who.userId, decided_at: new Date().toISOString() });
          created++;
        }
        return res.json({ success: true, created });
      }

      if (!body.program_id) return res.status(400).json({ success: false, error: 'program_id required' });
      const program = await getProgram(db, body.program_id);
      if (!program) return res.status(404).json({ success: false, error: 'Program not found' });

      if (action === 'ensure_project') return res.json({ success: true, ...(await ensureProject(db, who, program, { applyTemplate: !!body.apply_template })) });

      if (action === 'add_task') {
        if (!String(body.title || '').trim()) return res.status(400).json({ success: false, error: 'title required' });
        const task = await createTask(db, who, program, body, {});
        return res.json({ success: true, task_id: task?.id });
      }

      if (action === 'scan') {
        const [items, issues, tests] = await Promise.all([
          db.get(`/plm_pack_items?program_id=eq.${enc(program.id)}&status=eq.changes_requested&select=id,name,current_version`).catch(() => []),
          db.get(`/plm_issues?program_id=eq.${enc(program.id)}&select=id,title,description,issue_type,severity,status`).catch(() => []),
          db.get(`/plm_test_results?program_id=eq.${enc(program.id)}&select=id,test_name,status,notes`).catch(() => []),
        ]);
        let packaging = [];
        if ((items || []).length) {
          const vs = (await db.get(`/plm_pack_versions?item_id=in.(${items.map((i) => enc(i.id)).join(',')})&select=id,item_id,version&order=version.desc`).catch(() => [])) || [];
          packaging = items.map((i) => { const v = vs.find((x) => x.item_id === i.id); return { name: i.name, status: 'changes_requested', version: v?.version || i.current_version, version_id: v?.id }; });
        }
        const n = await saveSuggestions(db, who, program, T.eventSuggestions({ program, packaging, issues: issues || [], tests: tests || [] }));
        return res.json({ success: true, added: n });
      }

      if (action === 'gate') {
        const n = await saveSuggestions(db, who, program, T.gateSuggestions(program, body.blockers || [], body.gate_id));
        return res.json({ success: true, added: n });
      }

      if (action === 'replan') {
        const [proj] = await linkedProjects(db, program.id);
        if (!proj) return res.json({ success: false, error: 'This program has no plan yet.' });
        const [secs, tasks] = await Promise.all([
          db.get(`/sections?project_id=eq.${enc(proj.id)}&select=id,name`),
          db.get(`/tasks?project_id=eq.${enc(proj.id)}&deleted_at=is.null&parent_task_id=is.null&status=not.in.(done,cancelled)&select=id,due_date,section_id,metadata`),
        ]);
        const byLabel = Object.fromEntries(T.STAGES.map(([k, l]) => [l.toLowerCase(), k]));
        const stageOf = (t) => byLabel[String((secs || []).find((x) => x.id === t.section_id)?.name || '').trim().toLowerCase()] || t.metadata?.plm_stage || null;
        if (body.mode === 'move_launch') {
          const last = (tasks || []).map((t) => String(t.due_date || '').slice(0, 10)).filter(Boolean).sort().pop();
          if (!last) return res.json({ success: false, error: 'No dated tasks to plan from.' });
          const d = new Date(last + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7);
          const target = d.toISOString().slice(0, 10);
          await db.update('plm_programs', `id=eq.${enc(program.id)}`, { target_launch_date: target, updated_at: new Date().toISOString() });
          return res.json({ success: true, target_launch_date: target });
        }
        const due = T.stageDue({ fromStage: program.current_stage || 'ideation', launchDate: program.target_launch_date });
        if (!due.meta.fits) return res.json({ success: false, error: program.target_launch_date ? 'The launch date is too close to fit every remaining stage. Move the launch date instead.' : 'Set a target launch date first.' });
        const cur = Math.max(0, T.STAGE_KEYS.indexOf(program.current_stage || 'ideation'));
        let n = 0;
        for (const t of tasks || []) {
          if (!t.metadata?.plm_template) continue; // leave dates people or Copilot set
          const st = stageOf(t); const i = T.STAGE_KEYS.indexOf(st);
          const want = i >= cur ? due[st] : due[T.STAGE_KEYS[cur]];
          if (!want || String(t.due_date || '').slice(0, 10) === want) continue;
          await db.update('tasks', `id=eq.${enc(t.id)}`, { due_date: want }); n++;
        }
        return res.json({ success: true, updated: n, compressed: due.meta.compressed, days: due.meta.days, typical: due.meta.typical });
      }

      if (action === 'brief') {
        if (!(process.env.ANTHROPIC_API_KEY || '').trim()) return res.json({ success: false, error: 'ANTHROPIC_API_KEY not set' });
        const pid = enc(program.id);
        const [proj, links, sent, gates] = await Promise.all([
          linkedProjects(db, program.id).then((x) => x[0]),
          db.get(`/plm_program_review_links?program_id=eq.${pid}&select=product_id`).catch(() => []),
          db.get(`/plm_agent_runs?program_id=eq.${pid}&kind=eq.review_insight&select=title,result&order=created_at.desc&limit=8`).catch(() => []),
          db.get(`/plm_gate_reviews?program_id=eq.${pid}&select=stage,decision,notes,decision_date&order=created_at.desc&limit=5`).catch(() => []),
        ]);
        const cardIds = [...new Set((links || []).map((l) => l.product_id).filter(Boolean))];
        const cards = (await db.get(cardIds.length ? `/plm_review_products?or=(program_id.eq.${pid},id.in.(${cardIds.join(',')}))&select=name,brand,is_ours,category,insights,published_rating` : `/plm_review_products?program_id=eq.${pid}&select=name,brand,is_ours,category,insights,published_rating`).catch(() => [])) || [];
        const tasks = proj ? ((await db.get(`/tasks?project_id=eq.${enc(proj.id)}&deleted_at=is.null&parent_task_id=is.null&select=title,status,due_date,priority,section_id&limit=400`).catch(() => [])) || []) : [];
        const secs = proj ? ((await db.get(`/sections?project_id=eq.${enc(proj.id)}&select=id,name`).catch(() => [])) || []) : [];
        const secName = Object.fromEntries(secs.map((x) => [x.id, x.name]));
        const open = tasks.filter((t) => !['done', 'cancelled'].includes(t.status));
        const byStage = {}; for (const t of tasks) { const k = secName[t.section_id] || 'Not filed'; byStage[k] = byStage[k] || { done: 0, total: 0 }; byStage[k].total++; if (t.status === 'done') byStage[k].done++; }
        const q = `Write the team share-out for this program. Read the program (get_program) and what's on file for it (formulations, claims, sourcing, test results, issues, packaging) before writing.
Today: ${new Date().toISOString().slice(0, 10)}. Stage: ${program.current_stage}. Priority: ${program.priority || 'medium'}. Target launch: ${program.target_launch_date || 'not set'}.
\n## Plan progress (stage checklist)\n${Object.entries(byStage).map(([k, v]) => `- ${k}: ${v.done}/${v.total} done`).join('\n') || '(no plan yet)'}
\n## Open tasks, soonest first\n${open.sort((a, b) => String(a.due_date || '9').localeCompare(String(b.due_date || '9'))).slice(0, 25).map((t) => `- ${t.title}${t.due_date ? ` (due ${t.due_date})` : ''}${t.priority && t.priority !== 'medium' ? ` [${t.priority}]` : ''}`).join('\n') || '(none)'}
${(gates || []).length ? `\n## Recent gate reviews\n${gates.map((g) => `- ${g.stage}: ${g.decision}${g.notes ? ` — ${String(g.notes).slice(0, 300)}` : ''}`).join('\n')}` : ''}
\n## Customer evidence (review read-outs linked to this program)\n${cards.filter((c) => c.insights).map((c) => `- ${c.is_ours ? 'OURS ' : ''}${c.brand || ''} ${c.name}${c.published_rating ? ` (${c.published_rating}★)` : ''}: ${String(c.insights.summary || '').slice(0, 700)} Unmet needs: ${(c.insights.unmet_needs || []).slice(0, 4).join('; ')}`).join('\n') || '(none linked)'}
${(sent || []).length ? `\n## Opportunities sent to this program from review scans\n${sent.map((r) => `- ${r.title}: ${String(r.result?.insight || '').slice(0, 400)}${r.result?.brief ? ` Brief: ${String(r.result.brief).slice(0, 400)}` : ''}`).join('\n')}` : ''}`;
        const run = await runAdvisor({ client: makeClient(anthropicFactory), db, userId: who.userId, orgId: who.orgId, allowWrites: false, mode: 'chemist', task: 'program_brief', question: q.slice(0, 60000), program_id: program.id, resultSchema: BRIEF_SCHEMA, maxSearch: 0, maxFetch: 0 });
        if (!run.result) return res.json({ success: false, error: "The summary didn't finish. Try again." });
        const now = new Date().toISOString();
        const saved = await db.insert('plm_agent_runs', { org_id: who.orgId, program_id: program.id, kind: 'program_brief', title: `Program brief: ${program.name}`, status: 'done', input: { program_id: program.id }, result: run.result, created_by: who.userId, finished_at: now }).catch(() => null);
        return res.json({ success: true, result: run.result, finished_at: now, run_id: Array.isArray(saved) ? saved[0]?.id : saved?.id });
      }
      if (action === 'suggest_ai') {
        if (!(process.env.ANTHROPIC_API_KEY || '').trim()) return res.json({ success: false, error: 'ANTHROPIC_API_KEY not set' });
        const proj = (await linkedProjects(db, program.id))[0];
        const open = proj ? ((await db.get(`/tasks?project_id=eq.${enc(proj.id)}&deleted_at=is.null&status=not.in.(done,cancelled)&select=title,due_date,priority&limit=200`)) || []) : [];
        const pending = (await db.get(`/plm_task_suggestions?program_id=eq.${enc(program.id)}&status=in.(pending,dismissed)&select=title,status&limit=200`)) || [];
        const q = `Program stage: ${program.current_stage}. Target launch: ${program.target_launch_date || 'not set'}.\n` +
          `Open tasks already in the plan (don't repeat these):\n${open.map((t) => `- ${t.title}${t.due_date ? ` (due ${t.due_date})` : ''}`).join('\n') || '(none)'}\n` +
          `Already suggested or dismissed (don't repeat):\n${pending.map((t) => `- ${t.title}`).join('\n') || '(none)'}`;
        const run = await runAdvisor({ client: makeClient(anthropicFactory), db, userId: who.userId, orgId: who.orgId, allowWrites: false, mode: 'chemist', task: 'task_plan', question: q, program_id: program.id, resultSchema: AI_SCHEMA, maxSearch: 0, maxFetch: 0 });
        const today = new Date();
        const list = (run.result?.tasks || []).slice(0, 8).map((t) => ({ ...t, source: 'ai', due_date: t.due_in_days > 0 ? new Date(today.getTime() + t.due_in_days * 864e5).toISOString().slice(0, 10) : null }));
        const n = await saveSuggestions(db, who, program, list);
        return res.json({ success: true, added: n });
      }
      return res.status(400).json({ success: false, error: 'Unknown action' });
    } catch (e) {
      console.error('[plm-work]', e.message);
      return res.status(500).json({ success: false, error: e.message });
    }
  });
};
module.exports._internal = { ensureProject, saveSuggestions, createTask };
