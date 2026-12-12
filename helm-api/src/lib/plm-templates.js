// Stage checklists for PLM programs. Each program gets one linked project with
// a section per stage; these are the default tasks in each section, filtered by
// program type and dated between today and the program's target launch.

const STAGES = [
  ['ideation', 'Ideation', 1], ['concept', 'Concept', 1], ['feasibility', 'Feasibility', 1.5],
  ['development', 'Development', 3], ['optimization', 'Optimization', 2.5], ['validation', 'Validation', 2],
  ['scale_up', 'Scale-Up', 1.5], ['regulatory', 'Regulatory', 1], ['launch_ready', 'Launch Ready', 1.5], ['launched', 'Launched', 1],
];
const STAGE_KEYS = STAGES.map((s) => s[0]);
const STAGE_LABEL = Object.fromEntries(STAGES.map(([k, l]) => [k, l]));

const ROLES = {
  product: 'Product lead', formulation: 'Formulation / R&D', sourcing: 'Sourcing & supply', quality: 'Quality',
  regulatory: 'Regulatory & claims', packaging: 'Packaging & design', marketing: 'Marketing', finance: 'Finance',
  ops: 'Operations & fulfilment', ecommerce: 'E-commerce & Amazon', cx: 'Customer Delight',
};

// [stage, title, role, priority, milestone?]
const TASKS = [
  ['ideation', 'Write the product brief: customer need, target claims, price point', 'product', 'high'],
  ['ideation', 'Pull review, survey and support insights for the category', 'marketing', 'medium'],
  ['ideation', 'Set target unit price, COGS and gross margin', 'finance', 'medium'],
  ['concept', 'Confirm target markets and channels', 'product', 'high'],
  ['concept', 'Draft the target claims list', 'regulatory', 'medium'],
  ['concept', 'Test the concept with customers', 'marketing', 'medium'],
  ['feasibility', 'Benchmark competitor products in the lab', 'formulation', 'medium'],
  ['feasibility', 'Shortlist contract manufacturers', 'sourcing', 'high'],
  ['feasibility', 'Check the regulatory pathway for each market', 'regulatory', 'high'],
  ['feasibility', 'First-pass cost model', 'finance', 'medium'],
  ['development', 'Develop the prototype formula', 'formulation', 'high'],
  ['development', 'Send RFPs for raw materials and packaging', 'sourcing', 'medium'],
  ['development', 'Packaging concept and dieline', 'packaging', 'medium'],
  ['development', 'Start stability testing', 'quality', 'high'],
  ['optimization', 'Lock the formula after performance testing', 'formulation', 'high'],
  ['optimization', 'Manufacturing trial at the contract manufacturer', 'sourcing', 'high'],
  ['optimization', 'Claims substantiation testing', 'regulatory', 'high'],
  ['optimization', 'Final COGS from supplier quotes', 'finance', 'medium'],
  ['validation', 'Production-scale validation run', 'quality', 'high'],
  ['validation', 'Packaging artwork approved', 'packaging', 'high'],
  ['validation', 'Regulatory sign-off for launch markets', 'regulatory', 'high'],
  ['validation', 'QC specs and COA requirements agreed', 'quality', 'medium'],
  ['scale_up', 'Place the first production PO', 'sourcing', 'high'],
  ['scale_up', 'Inbound to the warehouse and set up the SKU in WMS', 'ops', 'medium'],
  ['scale_up', 'Create SKUs, UPCs and channel listings', 'ecommerce', 'medium'],
  ['regulatory', 'SDS and labels compliant in every market', 'regulatory', 'high'],
  ['regulatory', 'Product registrations filed', 'regulatory', 'medium'],
  ['launch_ready', 'Launch plan and creative', 'marketing', 'high'],
  ['launch_ready', 'Website PDP and Amazon listing ready to go live', 'ecommerce', 'high'],
  ['launch_ready', 'Customer Delight macros and FAQ', 'cx', 'medium'],
  ['launch_ready', 'Pricing and subscription offers set', 'finance', 'medium'],
  ['launch_ready', 'Launch go / no-go', 'product', 'high', true],
  ['launched', '30-day post-launch review: reviews, returns, support tickets', 'product', 'medium'],
];

// Which roles a program type needs. Missing types get the full checklist.
const TYPE_ROLES = {
  packaging_change: ['product', 'packaging', 'regulatory', 'sourcing', 'ops', 'ecommerce', 'marketing'],
  cost_reduction: ['product', 'formulation', 'sourcing', 'quality', 'finance', 'ops'],
  claim_addition: ['product', 'regulatory', 'marketing', 'packaging', 'ecommerce'],
  reformulation: ['product', 'formulation', 'sourcing', 'quality', 'regulatory', 'packaging', 'finance', 'cx'],
};
const TYPE_FROM = { packaging_change: 'development', cost_reduction: 'feasibility', claim_addition: 'concept', reformulation: 'feasibility' };

const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; };

// Due date for each remaining stage: the time to launch split by stage weight, with
// Launch Ready finishing a few days before launch. Only when launch is too close to give
// every stage at least a day (or is missing or past) does the plan run on its own
// typical pace (2 weeks a stage, or 6 months without a date); the result says so.
const TYPICAL_DAYS = Math.round(STAGES.slice(0, STAGE_KEYS.indexOf('launch_ready') + 1).reduce((s, x) => s + x[2], 0) * 7);
function stageDue({ fromStage, launchDate, today = new Date() }) {
  const from = Math.max(0, STAGE_KEYS.indexOf(fromStage));
  const rest = STAGES.slice(from, STAGE_KEYS.indexOf('launch_ready') + 1);
  const t0 = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const launch = launchDate ? new Date(String(launchDate).slice(0, 10) + 'T00:00:00Z') : null;
  const days = launch ? Math.round((launch - t0) / 864e5) : null;
  let end; let fits = false;
  if (launch && days >= rest.length + 1) { fits = true; end = addDays(launch, -Math.min(7, Math.max(1, Math.floor(days * 0.05)))); }
  else end = addDays(t0, Math.max(rest.length * 14, launch ? 0 : 180));
  const span = (end - t0) / 864e5; const total = rest.reduce((s, x) => s + x[2], 0) || 1;
  const typical = rest.reduce((s, x) => s + x[2], 0) * 7;
  const out = {}; let acc = 0;
  for (const [k, , w] of rest) { acc += w; out[k] = ymd(addDays(t0, Math.max(1, Math.round((span * acc) / total)))); }
  out.launched = ymd(fits ? launch : addDays(end, 30));
  Object.defineProperty(out, 'meta', { value: { fits, days, typical: Math.round(typical), compressed: fits && days < typical * 0.6 }, enumerable: false });
  return out;
}

// The checklist for a program: sections (stages from the current one on) and tasks.
function buildChecklist(program, { owners = {}, today = new Date() } = {}) {
  const type = program.program_type || 'new_product';
  const roles = TYPE_ROLES[type]; const typeFrom = TYPE_FROM[type];
  const cur = Math.max(0, STAGE_KEYS.indexOf(program.current_stage || 'ideation'));
  const from = Math.max(cur, typeFrom ? STAGE_KEYS.indexOf(typeFrom) : 0);
  const due = stageDue({ fromStage: STAGE_KEYS[from], launchDate: program.target_launch_date, today });
  const sections = STAGES.slice(from).map(([key, label], i) => ({ key, name: label, sort_order: i }));
  const tasks = TASKS.filter(([stage, , role]) => STAGE_KEYS.indexOf(stage) >= from && (!roles || roles.includes(role)))
    .map(([stage, title, role, priority, milestone], i) => ({
      stage, title, role, priority, due_date: due[stage] || null, assignee_id: owners[role] || null, sort_order: i,
      metadata: { plm_role: role, plm_stage: stage, plm_template: true, ...(milestone ? { is_milestone: true } : {}) },
    }));
  return { sections, tasks };
}

// Tasks worth adding from what's happening in the program (no AI): artwork with
// changes requested, open serious issues, failed tests, gate blockers.
function eventSuggestions({ program, packaging = [], issues = [], tests = [] }) {
  const out = [];
  for (const p of packaging) if (p.status === 'changes_requested' && p.version_id) out.push({ title: `Revise artwork: ${p.name} (v${p.version} changes requested)`, role: 'packaging', stage: program.current_stage, priority: 'high', source: 'packaging', source_ref: `pack:${p.version_id}`, description: p.note || null });
  for (const i of issues) if (!['resolved', 'closed'].includes(i.status) && ['critical', 'major'].includes(i.severity)) out.push({ title: `Resolve issue: ${i.title}`, role: roleForIssue(i.issue_type), stage: program.current_stage, priority: i.severity === 'critical' ? 'urgent' : 'high', source: 'issue', source_ref: `issue:${i.id}`, description: i.description || null });
  for (const t of tests) if (['failed', 'fail'].includes(String(t.status || '').toLowerCase())) out.push({ title: `Follow up the failed test: ${t.test_name}`, role: 'quality', stage: program.current_stage, priority: 'high', source: 'test', source_ref: `test:${t.id}`, description: t.notes || null });
  return out;
}
function gateSuggestions(program, blockers = [], gateId = null) {
  return (blockers || []).filter((b) => b && (b.item || b.next_action)).map((b) => ({
    title: String(b.next_action || b.item).slice(0, 240), description: b.next_action && b.item ? `Gate blocker: ${b.item}` : null,
    role: b.owner_role && ROLES[b.owner_role] ? b.owner_role : 'product', stage: program.current_stage, priority: b.severity === 'critical' ? 'urgent' : 'high',
    source: 'gate', source_ref: `gate:${gateId || program.current_stage}:${String(b.next_action || b.item).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80)}`,
  }));
}
function roleForIssue(t) {
  return { formulation: 'formulation', packaging: 'packaging', regulatory: 'regulatory', supply: 'sourcing', sourcing: 'sourcing', manufacturing: 'sourcing', quality: 'quality' }[t] || 'product';
}

module.exports = { STAGES, STAGE_KEYS, STAGE_LABEL, ROLES, TASKS, TYPE_ROLES, TYPICAL_DAYS, stageDue, buildChecklist, eventSuggestions, gateSuggestions };
