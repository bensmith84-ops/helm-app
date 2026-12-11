const test = require('node:test');
const assert = require('node:assert');
const { ensureProject, createTask, saveSuggestions } = require('../src/routes/plm-work')._internal;

function fakeDb(seed = {}) {
  const t = { projects: [], sections: [], tasks: [], project_members: [], plm_role_owners: [], plm_task_suggestions: [], ...seed };
  let n = 0; const id = () => `id${++n}`;
  const where = (path) => { const [tbl, q = ''] = path.replace(/^\//, '').split('?'); const f = q.split('&').filter((x) => /=eq\./.test(x)).map((x) => x.split('=eq.')); return { tbl, rows: (t[tbl] || []).filter((r) => f.every(([k, v]) => String(r[k]) === decodeURIComponent(v))) }; };
  return { t,
    get: async (p) => where(p).rows,
    insert: async (tbl, row) => { const r = { id: id(), ...row }; t[tbl].push(r); return r; },
    insertMany: async (tbl, rows) => rows.map((row) => { const r = { id: id(), ...row }; t[tbl].push(r); return r; }),
    upsertMany: async (tbl, rows, on) => { const keys = on.split(','); const out = []; for (const row of rows) { if (t[tbl].some((x) => keys.every((k) => x[k] === row[k]))) continue; const r = { id: id(), ...row }; t[tbl].push(r); out.push(r); } return out; },
    update: async (tbl, f, patch) => { const [k, v] = f.split('=eq.'); for (const r of t[tbl]) if (String(r[k]) === decodeURIComponent(v)) Object.assign(r, patch); return []; },
  };
}
const who = { orgId: 'o1', userId: 'u1' };
const program = { id: 'p1', name: 'Dish tabs', current_stage: 'launch_ready', program_type: 'new_product', target_launch_date: '2099-01-01' };

test('creates the project with sections and the checklist once', async () => {
  const db = fakeDb({ plm_role_owners: [{ org_id: 'o1', role: 'cx', user_id: 'u-cx' }] });
  const r = await ensureProject(db, who, program);
  assert.ok(r.created); assert.ok(r.tasks > 0);
  assert.strictEqual(db.t.projects[0].plm_program_id, 'p1');
  assert.deepStrictEqual(db.t.sections.map((s) => s.name), ['Launch Ready', 'Launched']);
  assert.strictEqual(db.t.tasks.find((x) => x.metadata.plm_role === 'cx').assignee_id, 'u-cx');
  assert.deepStrictEqual(db.t.project_members.map((m) => m.user_id).sort(), ['u-cx', 'u1']);
  const again = await ensureProject(db, who, program);
  assert.strictEqual(again.created, false); assert.strictEqual(again.tasks, 0);
  const re = await ensureProject(db, who, program, { applyTemplate: true });
  assert.strictEqual(re.tasks, 0, 'no duplicate checklist tasks');
});

test('accepted suggestions land in the stage section; references dedupe', async () => {
  const db = fakeDb();
  const cache = {};
  const task = await createTask(db, who, program, { title: 'Fix label', stage: 'validation', priority: 'high', source: 'packaging' }, cache);
  assert.strictEqual(db.t.sections.find((s) => s.id === task.section_id).name, 'Validation');
  const a = await saveSuggestions(db, who, program, [{ title: 'A', source: 'issue', source_ref: 'issue:1' }, { title: 'B' }]);
  const b = await saveSuggestions(db, who, program, [{ title: 'A', source: 'issue', source_ref: 'issue:1' }]);
  assert.strictEqual(a, 2); assert.strictEqual(b, 0);
});
