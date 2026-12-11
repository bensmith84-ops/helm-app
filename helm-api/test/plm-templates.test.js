const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/lib/plm-templates');

const today = new Date('2027-01-01T00:00:00Z');

test('new product from ideation gets every stage and the full checklist', () => {
  const { sections, tasks } = T.buildChecklist({ program_type: 'new_product', current_stage: 'ideation', target_launch_date: '2027-12-01' }, { today });
  assert.deepStrictEqual(sections.map((s) => s.key), T.STAGE_KEYS);
  assert.strictEqual(tasks.length, T.TASKS.length);
  const launchReady = tasks.filter((t) => t.stage === 'launch_ready').map((t) => t.due_date);
  assert.ok(launchReady.every((d) => d === '2027-12-01'));
  assert.ok(tasks.find((t) => t.title.includes('go / no-go')).metadata.is_milestone);
});

test('checklist starts at the current stage and dates run in stage order', () => {
  const { sections, tasks } = T.buildChecklist({ current_stage: 'validation', target_launch_date: '2027-06-01' }, { today });
  assert.strictEqual(sections[0].key, 'validation');
  assert.ok(!tasks.some((t) => t.stage === 'development'));
  const order = tasks.map((t) => t.due_date);
  assert.deepStrictEqual(order, [...order].sort());
});

test('program type narrows roles and start stage', () => {
  const { tasks } = T.buildChecklist({ program_type: 'packaging_change', current_stage: 'ideation' }, { today });
  assert.ok(tasks.length > 0);
  assert.ok(!tasks.some((t) => t.role === 'formulation'));
  assert.ok(!tasks.some((t) => ['ideation', 'concept', 'feasibility'].includes(t.stage)));
});

test('role owners assign tasks', () => {
  const { tasks } = T.buildChecklist({ current_stage: 'launch_ready' }, { owners: { cx: 'u-cx' }, today });
  assert.strictEqual(tasks.find((t) => t.role === 'cx').assignee_id, 'u-cx');
  assert.strictEqual(tasks.find((t) => t.role === 'marketing').assignee_id, null);
});

test('missing or past launch dates still give future dates', () => {
  const due = T.stageDue({ fromStage: 'development', launchDate: '2026-01-01', today });
  assert.ok(Object.values(due).every((d) => d > '2027-01-01'));
  const none = T.stageDue({ fromStage: 'ideation', launchDate: null, today });
  assert.strictEqual(none.launch_ready, '2027-06-30');
});

test('event and gate suggestions carry a stable reference', () => {
  const program = { current_stage: 'validation' };
  const ev = T.eventSuggestions({ program,
    packaging: [{ name: 'Front label', status: 'changes_requested', version: 3, version_id: 'v3' }],
    issues: [{ id: 'i1', title: 'Leaking pouch', severity: 'critical', status: 'open', issue_type: 'packaging' }, { id: 'i2', title: 'Minor', severity: 'minor', status: 'open' }, { id: 'i3', title: 'Done', severity: 'major', status: 'resolved' }],
    tests: [{ id: 't1', test_name: 'Freeze-thaw', status: 'Failed' }, { id: 't2', test_name: 'pH', status: 'passed' }] });
  assert.deepStrictEqual(ev.map((x) => x.source_ref), ['pack:v3', 'issue:i1', 'test:t1']);
  assert.strictEqual(ev[1].priority, 'urgent'); assert.strictEqual(ev[1].role, 'packaging');
  const g = T.gateSuggestions(program, [{ item: 'No stability data', next_action: 'Start 12-week stability', severity: 'critical' }, {}], 'g1');
  assert.strictEqual(g.length, 1); assert.strictEqual(g[0].title, 'Start 12-week stability'); assert.strictEqual(g[0].source_ref, 'gate:g1:start-12-week-stability');
});
