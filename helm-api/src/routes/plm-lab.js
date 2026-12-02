// POST /plm-lab - reads a third-party lab report (PDF) and returns what's in it:
// the report's facts and conditions, each product tested, every result (metric x
// fabric x stain x wash cycle), and a suggested match for each product to our PLM
// programs (with a version label) or a product card (competitors). Nothing is
// saved here: the app shows the read-out for the user to confirm, then saves it
// with row-level security as the user.
//
//   extract { pdf_base64, file_name, program_id? } -> { report, samples, results }
const { resolveUserDb, makeClient } = require('../lib/advisor/engine');

const MODELS = (process.env.PLM_LAB_MODELS || 'claude-sonnet-5-5,claude-opus-5-5,claude-sonnet-4-6').split(',').map((s) => s.trim()).filter(Boolean);
const TYPES = ['stain_removal', 'greying', 'yellowing', 'other'];
const METRICS = ['sri', 'stain_delta_e', 'redeposition_delta_e', 'wi', 'wi_delta', 'yi', 'yi_delta', 'other'];
const FABRICS = ['cotton', 'poly_cotton', 'polyester', 'other'];
const CATS = ['laundry_sheets', 'dish_tabs', 'stain_remover', 'toilet', 'multi_surface', 'scent_booster', 'other'];
const MAX_PDF_BYTES = 20 * 1024 * 1024;

const s = { type: ['string', 'null'] }; const n = { type: ['number', 'null'] };
const TOOL = {
  name: 'submit_report',
  description: 'Submit everything read from the lab report.',
  input_schema: { type: 'object', required: ['report', 'samples', 'results'], properties: {
    report: { type: 'object', required: ['title', 'report_type'], properties: {
      title: { type: 'string' }, lab: s, lab_project_id: s, report_type: { type: 'string', enum: TYPES }, standard: s,
      tested_on: { ...s, description: 'YYYY-MM-DD; first testing date' }, reported_on: { ...s, description: 'YYYY-MM-DD' },
      conditions: { type: 'object', properties: {
        washer: s, dryer: s, wash_setting: s, temperature: { ...s, description: 'as stated, e.g. "cold (17±1°C)"' }, temperature_c: n,
        water_hardness: s, wash_cycles: n, ballast: s, instrument: s, notes: s } },
      summary: { type: 'string', description: '2-3 plain sentences: what was tested and who did best, with the key numbers' },
    } },
    samples: { type: 'array', items: { type: 'object', required: ['name'], properties: {
      name: { type: 'string', description: 'product name exactly as in the report' }, lab_code: s, lot: s, dose: s, received_on: { ...s, description: 'YYYY-MM-DD' },
      is_ours: { type: 'boolean', description: "true when the product is the client's own (the report was prepared for them and it carries their brand or a version code)" },
      brand: s, product_name: { ...s, description: 'name without brand' }, version_label: { ...s, description: 'version or formula code in the name, e.g. V-24' },
      category: { type: 'string', enum: CATS },
      match_program_id: { ...s, description: 'id from the programs list when this is clearly that product (ours only)' },
      match_product_id: { ...s, description: 'id from the product cards list when this is the same product' },
      match_confidence: { ...n, description: '0-1 for the chosen match' }, match_reason: s,
    } } },
    results: { type: 'array', items: { type: 'object', required: ['sample', 'metric', 'value'], properties: {
      sample: { type: 'string', description: 'the sample name exactly as in samples[].name' },
      metric: { type: 'string', enum: METRICS }, label: { ...s, description: "lab's name for the measure when metric is other" },
      fabric: { type: ['string', 'null'], enum: [...FABRICS, null] }, substrate: { ...s, description: 'fabric as named in the report' },
      stain: s, cycle: { ...n, description: 'wash cycle number; 0 for virgin/initial/unwashed' }, value: { type: 'number' }, std_dev: n,
    } } },
  } },
};

function systemPrompt(programs, products) {
  return `You read third-party laundry and cleaning lab reports for Earth Breeze's product team and turn them into structured data.

Read every results table. Record one result per number:
- Stain removal (ASTM D4265 and similar): per stain, "sri" (Stain Removal Index, 0-100, higher is better) and "stain_delta_e" (colour difference left after washing). Record the fabric the stains were on. Do not record the report's totals; they are recomputed.
- Soil redeposition Delta E on a white tracer: "redeposition_delta_e" (lower is better).
- Greying / whiteness (ASTM E313 whiteness index): "wi" per fabric per cycle, with cycle 0 for virgin/unwashed/initial, and "wi_delta" per fabric per cycle when the report gives it.
- Yellowing (yellowness index): "yi" and "yi_delta" the same way.
- Anything else numeric: "other" with its label.
Fabric: map to cotton, poly_cotton (any polyester/cotton blend), polyester or other, and keep the report's own name in substrate. Copy numbers exactly; include standard deviations.

Products: list each product tested. Earth Breeze is the client; its products usually carry a version or formula code (e.g. "Laundry Sheets V-24") and no other brand. Other brands are competitors (e.g. "A+H" is Arm & Hammer).
Match each product to Helm's records when you are confident it is the same product:
- Our programs (match_program_id, ours only): ${programs.length ? programs.map((p) => `${p.id} = ${p.name}${p.category ? ` (${p.category})` : ''}`).join('; ') : 'none'}
- Product cards (match_product_id, ours or competitors): ${products.length ? products.map((p) => `${p.id} = ${p.brand ? p.brand + ' ' : ''}${p.name} [${p.category}${p.is_ours ? ', ours' : ''}]`).join('; ') : 'none'}
Give match_confidence (0-1) and a short reason; leave the match empty when unsure rather than guessing. Version codes in our product names go in version_label.
Then call submit_report once.`;
}

const ymdOrNull = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

// Keep what the model returned only where it fits the schema and the candidate lists.
function clean(out, programs, products) {
  const pIds = new Set(programs.map((p) => p.id)); const cIds = new Set(products.map((p) => p.id));
  const r = out.report || {};
  const report = {
    title: String(r.title || 'Lab report').slice(0, 300), lab: r.lab || null, lab_project_id: r.lab_project_id || null,
    report_type: TYPES.includes(r.report_type) ? r.report_type : 'other', standard: r.standard || null,
    tested_on: ymdOrNull(r.tested_on), reported_on: ymdOrNull(r.reported_on), conditions: r.conditions && typeof r.conditions === 'object' ? r.conditions : {},
    summary: r.summary || null,
  };
  const samples = (out.samples || []).filter((x) => x && x.name).map((x, i) => {
    const prog = pIds.has(x.match_program_id) ? x.match_program_id : null;
    const prod = cIds.has(x.match_product_id) ? x.match_product_id : null;
    return { key: String(i), name: String(x.name).slice(0, 300), lab_code: x.lab_code || null, lot: x.lot || null, dose: x.dose || null, received_on: ymdOrNull(x.received_on),
      is_ours: !!x.is_ours, brand: x.brand || null, product_name: x.product_name || null, version_label: x.version_label || null,
      category: CATS.includes(x.category) ? x.category : 'other', program_id: x.is_ours ? prog : null, product_id: prod,
      confidence: Math.max(0, Math.min(1, num(x.match_confidence) ?? 0)), reason: x.match_reason || null };
  });
  const byName = new Map(samples.map((x) => [x.name.toLowerCase().trim(), x.key]));
  const results = []; let dropped = 0;
  for (const x of out.results || []) {
    const key = byName.get(String(x.sample || '').toLowerCase().trim()); const v = num(x.value);
    if (key == null || v == null || !METRICS.includes(x.metric)) { dropped++; continue; }
    results.push({ sample: key, metric: x.metric, label: x.label || null, fabric: FABRICS.includes(x.fabric) ? x.fabric : null, substrate: x.substrate || null,
      stain: x.stain || null, cycle: num(x.cycle) == null ? null : Math.round(num(x.cycle)), value: v, std_dev: num(x.std_dev) });
  }
  return { report, samples, results, dropped };
}

module.exports = function mount(app, { pool, anthropicFactory, verifyFirebase, fetchImpl = fetch } = {}) {
  const verifyFb = verifyFirebase || ((t) => require('firebase-admin').auth().verifyIdToken(t));

  app.post('/plm-lab', async (req, res) => {
    const started = Date.now();
    try {
      if (!(process.env.ANTHROPIC_API_KEY || '').trim()) return res.json({ success: false, error: 'ANTHROPIC_API_KEY not set' });
      const who = await resolveUserDb(req, { pool, verifyFirebase: verifyFb, fetchImpl });
      if (who.error) return res.status(who.error[0]).json({ success: false, error: who.error[1] });
      const body = req.body || {};
      if (body.action !== 'extract') return res.status(400).json({ success: false, error: 'Unknown action' });
      const b64 = String(body.pdf_base64 || '').replace(/^data:[^,]*,/, '');
      if (!b64) return res.status(400).json({ success: false, error: 'Attach the report PDF' });
      if (b64.length * 0.75 > MAX_PDF_BYTES) return res.status(413).json({ success: false, error: 'That PDF is over 20 MB' });

      const [programs, products] = await Promise.all([
        who.db.get('/plm_programs?select=id,name,category&deleted_at=is.null&order=created_at.desc&limit=200').catch(() => []),
        who.db.get('/plm_review_products?select=id,name,brand,category,is_ours&order=created_at.desc&limit=400').catch(() => []),
      ]);
      const client = makeClient(anthropicFactory);
      let resp; let model; let lastErr;
      for (const m of MODELS) {
        try {
          resp = await client.messages.create({
            model: m, max_tokens: 16000, system: systemPrompt(programs || [], products || []),
            tools: [TOOL], tool_choice: { type: 'tool', name: 'submit_report' },
            messages: [{ role: 'user', content: [
              { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 }, title: String(body.file_name || 'report.pdf').slice(0, 200) },
              { type: 'text', text: `Read this lab report${body.program_id ? ` (uploaded from program ${body.program_id})` : ''} and submit everything with submit_report.` },
            ] }],
          });
          model = m; break;
        } catch (e) {
          lastErr = e;
          if (!(e?.status === 404 || /model/i.test(e?.message || ''))) throw e;
        }
      }
      if (!resp) throw lastErr || new Error('No model available');
      const use = (resp.content || []).find((c) => c.type === 'tool_use');
      if (!use) throw new Error("The report couldn't be read. Try again.");
      const out = clean(use.input || {}, programs || [], products || []);
      if (!out.results.length) return res.json({ success: false, error: "No results tables were found in that PDF." });
      console.log(JSON.stringify({ event: 'plm_lab_extract', model, samples: out.samples.length, results: out.results.length, dropped: out.dropped, ms: Date.now() - started }));
      return res.json({ success: true, ...out, model, usage: resp.usage || null });
    } catch (e) {
      console.error('[plm-lab]', e?.status || '', e?.message);
      return res.json({ success: false, error: e?.message || String(e) });
    }
  });
};

module.exports._internal = { clean, systemPrompt, TOOL, METRICS, FABRICS };
