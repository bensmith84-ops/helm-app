const test = require('node:test');
const assert = require('node:assert');
const { clean, systemPrompt } = require('../src/routes/plm-lab')._internal;
const stain = require('./fixtures/lab-stain.json');
const grey = require('./fixtures/lab-greying.json');

const programs = [{ id: 'p-sheets', name: 'Laundry Sheets', category: 'laundry_sheets' }];
const products = [{ id: 'c-ah', name: 'Power Sheets Plus Oxi', brand: 'Arm & Hammer', category: 'laundry_sheets', is_ours: false }];

test('lab: stain-removal report keeps every SRI and Delta E per stain', () => {
  const out = clean({ ...stain, samples: stain.samples.map((s) => (s.is_ours ? { ...s, match_program_id: 'p-sheets', match_confidence: 0.9 } : { ...s, match_product_id: 'c-ah', match_confidence: 0.95 })) }, programs, products);
  assert.equal(out.report.report_type, 'stain_removal');
  assert.equal(out.samples.length, 2);
  const ours = out.samples.find((s) => s.is_ours); const them = out.samples.find((s) => !s.is_ours);
  assert.equal(ours.program_id, 'p-sheets'); assert.equal(ours.version_label, 'V-24'); assert.equal(them.product_id, 'c-ah');
  const sri = out.results.filter((r) => r.metric === 'sri' && r.sample === ours.key);
  assert.equal(sri.length, 19);
  assert.ok(Math.abs(sri.reduce((a, r) => a + r.value, 0) - 494.69) < 0.02);
  assert.equal(out.results.filter((r) => r.metric === 'redeposition_delta_e').length, 2);
  assert.equal(out.dropped, 0);
});

test('lab: greying report keeps whiteness by fabric and cycle', () => {
  const out = clean(grey, programs, products);
  const v = out.samples.find((s) => s.is_ours);
  const poly = out.results.filter((r) => r.sample === v.key && r.metric === 'wi' && r.fabric === 'polyester').sort((a, b) => a.cycle - b.cycle);
  assert.deepEqual(poly.map((r) => [r.cycle, r.value]), [[0, 73.4], [1, 69.4], [3, 67], [5, 65.2]]);
  assert.equal(out.results.filter((r) => r.metric === 'wi_delta').length, 18);
});

test('lab: drops matches to ids that were not offered, results for unknown samples, and bad metrics', () => {
  const out = clean({
    report: { title: 'x', report_type: 'nonsense', tested_on: 'Nov 26' },
    samples: [{ name: 'A', is_ours: false, match_product_id: 'made-up' }, { name: 'B', is_ours: false, match_program_id: 'p-sheets' }],
    results: [{ sample: 'A', metric: 'sri', value: 10 }, { sample: 'Z', metric: 'sri', value: 1 }, { sample: 'a', metric: 'bogus', value: 1 }, { sample: 'A', metric: 'wi', value: 'n/a' }],
  }, programs, products);
  assert.equal(out.report.report_type, 'other'); assert.equal(out.report.tested_on, null);
  assert.equal(out.samples[0].product_id, null);
  assert.equal(out.samples[1].program_id, null, 'competitors never link to our programs');
  assert.equal(out.results.length, 1); assert.equal(out.dropped, 3);
});

test('lab: prompt lists the candidates to match against', () => {
  const p = systemPrompt(programs, products);
  assert.ok(p.includes('p-sheets = Laundry Sheets') && p.includes('c-ah = Arm & Hammer Power Sheets Plus Oxi'));
});

test('lab: ties results to products when tables use lab codes or short names', () => {
  const out = clean({
    report: { title: 'Greying', report_type: 'greying' },
    samples: [
      { name: 'Earth Breeze Laundry Sheets V-24', lab_code: 'S-101', is_ours: true, version_label: 'V-24', product_name: 'Laundry Sheets' },
      { name: 'Arm & Hammer Power Sheets Plus Oxi, Clean Cotton Scent', lab_code: 'S-102', brand: 'Arm & Hammer', product_name: 'Power Sheets Plus Oxi' },
    ],
    results: [
      { sample: 'S-101', metric: 'wi', fabric: 'cotton', cycle: 0, value: 80 },
      { sample: 'V-24', metric: 'wi', fabric: 'cotton', cycle: 1, value: 79 },
      { sample: 'A&H Power Sheets Plus Oxi', metric: 'wi', fabric: 'cotton', cycle: 1, value: 77 },
      { sample: 'arm and hammer power sheets plus oxi clean cotton scent', metric: 'wi', fabric: 'cotton', cycle: 0, value: 80.1 },
      { sample: 'Sheets', metric: 'wi', value: 1 },
    ],
  }, programs, products);
  assert.deepEqual(out.results.map((r) => r.sample), ['0', '0', '1', '1']);
  assert.equal(out.dropped, 1, 'a name that fits both products is not guessed');
});

test('lab: a single product takes every result', () => {
  const out = clean({ report: { title: 'x', report_type: 'greying' }, samples: [{ name: 'Only One' }], results: [{ sample: 'Sample A', metric: 'wi', value: 70 }, { metric: 'wi', value: 71 }] }, programs, products);
  assert.equal(out.results.length, 2);
});

// Route: a stringified results array is accepted, and an empty first read is retried once.
const express = require('express');
const mountLab = require('../src/routes/plm-lab');
async function runRoute(responses) {
  process.env.ANTHROPIC_API_KEY = 'test'; process.env.POSTGREST_URL = 'http://localhost:1';
  process.env.PGPASSWORD = process.env.PGPASSWORD || 'test-only';
  const calls = [];
  const anthropicFactory = () => ({ messages: { create: async (req) => { calls.push(req); const r = responses[calls.length - 1]; return { stop_reason: 'tool_use', usage: {}, content: [{ type: 'tool_use', name: 'submit_report', input: r }] }; } } });
  const fetchImpl = async (url) => ({ ok: true, status: 200, json: async () => (/org_memberships/.test(url) ? [{ org_id: 'o1', role: 'admin' }] : []), text: async () => (/org_memberships/.test(url) ? '[{"org_id":"o1","role":"admin"}]' : '[]'), headers: new Map() });
  const app = express(); app.use(express.json({ limit: '5mb' }));
  mountLab(app, { pool: { query: async () => ({ rows: [{ id: 'u1' }] }) }, anthropicFactory, verifyFirebase: async () => ({ sub: 'f1', email: 'a@b.c' }), fetchImpl });
  const srv = app.listen(0); const port = srv.address().port;
  try {
    const r = await fetch(`http://127.0.0.1:${port}/plm-lab`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' }, body: JSON.stringify({ action: 'extract', pdf_base64: 'JVBERi0=' }) });
    return { body: await r.json(), calls };
  } finally { srv.close(); }
}
const greyInput = { report: { title: 'Greying', report_type: 'greying' }, samples: [{ name: 'Laundry Sheets V-24', is_ours: true }, { name: 'A+H Power Sheets Plus Oxi, Clean Cotton Scent' }],
  results: [{ sample: 'Laundry Sheets V-24', metric: 'wi', fabric: 'cotton', cycle: 0, value: 76.2 }, { sample: 'A+H Power Sheets Plus Oxi, Clean Cotton Scent', metric: 'wi', fabric: 'cotton', cycle: 0, value: 75.1 }] };

test('lab route: accepts results sent as a JSON string', async () => {
  const { body, calls } = await runRoute([{ ...greyInput, results: JSON.stringify(greyInput.results) }]);
  assert.equal(body.success, true, body.error); assert.equal(body.results.length, 2); assert.equal(calls.length, 1);
});

test('lab route: retries once when the first read has no results', async () => {
  const { body, calls } = await runRoute([{ ...greyInput, results: [] }, greyInput]);
  assert.equal(body.success, true, body.error); assert.equal(calls.length, 2);
  assert.match(calls[1].messages[0].content[1].text, /had no results/);
});

test('lab route: still empty after a retry says so', async () => {
  const { body, calls } = await runRoute([{ ...greyInput, results: [] }, { ...greyInput, results: [] }]);
  assert.equal(body.success, false); assert.equal(calls.length, 2); assert.match(body.error, /No results tables/);
});

test('lab: malodor and dishwash results keep controls, units and the new measures', () => {
  const out = clean({
    report: { title: 'Malodor', report_type: 'malodor' },
    samples: [{ name: 'Water Control', is_control: true, is_ours: true, match_program_id: 'p-sheets' }, { name: 'Earth Breeze (Fragrance Free) L06-LS-FF30S', is_ours: true, version_label: 'L-06' }, { name: 'Purex Bright Clean', match_product_id: 'c-ah' }],
    results: [{ sample: 'Water Control', metric: 'malodor_rating', stain: 'Garlic Oil', value: 1.4, std_dev: 0.5 },
      { sample: 'Earth Breeze (Fragrance Free) L06-LS-FF30S', metric: 'malodor_rating', stain: 'Garlic Oil', value: 1.0 },
      { sample: 'Purex Bright Clean', metric: 'gloss', substrate: '304 stainless steel', cycle: 3, value: 122, unit: 'GU' }],
  }, programs, products);
  assert.equal(out.samples[0].is_control, true); assert.equal(out.samples[0].is_ours, false); assert.equal(out.samples[0].program_id, null);
  assert.equal(out.results.length, 3); assert.equal(out.results[2].unit, 'GU'); assert.equal(out.report.report_type, 'malodor');
});

test('lab route: compact result rows are read by sample index', async () => {
  const rows = [[0, 'sri', 'Grass', 'Cotton', 'cotton', null, 61.2, 2.1, null], [1, 'sri', 'Grass', 'Cotton', 'cotton', null, 55.0, null, null], [1, 'other', null, null, null, null, 3, null, 'Panel score']];
  const { body } = await runRoute([{ ...greyInput, results: rows }]);
  assert.equal(body.success, true, body.error); assert.equal(body.results.length, 3);
  assert.deepEqual(body.results.map((r) => r.sample), ['0', '1', '1']); assert.equal(body.results[2].label, 'Panel score'); assert.equal(body.results[0].std_dev, 2.1);
});
