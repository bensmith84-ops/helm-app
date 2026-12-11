const test = require('node:test');
const assert = require('node:assert');
const { runTool } = require('../src/lib/advisor/tools');

test('create_rfp saves a draft RFP with its items and reports it', async () => {
  const rows = { plm_rfps: [], plm_rfp_items: [] };
  const db = { insert: async (t, r) => { const x = { id: 'r1', ...r }; rows[t].push(x); return x; }, insertMany: async (t, rs) => { rows[t].push(...rs); return rs; } };
  const ctx = { orgId: 'o1', userId: 'u1', created: [] };
  const out = await runTool(db, ctx, 'create_rfp', { program_id: 'p1', name: 'Dish tab CM', rfp_type: 'contract_manufacturer', description: 'Full brief', due_date: 'soon', target_volume: 500000, items: [{ item_name: 'Tablets 20g', quantity: 500000, quantity_unit: 'units' }, { specification: 'no name' }] });
  assert.strictEqual(out.success, true); assert.strictEqual(out.items, 1);
  assert.strictEqual(rows.plm_rfps[0].status, 'draft'); assert.strictEqual(rows.plm_rfps[0].due_date, null); assert.strictEqual(rows.plm_rfps[0].org_id, 'o1');
  assert.strictEqual(rows.plm_rfp_items[0].rfp_id, 'r1');
  assert.match(ctx.created[0].result.message, /Sourcing → RFPs with 1 item/);
});
