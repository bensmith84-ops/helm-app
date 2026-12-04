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
const TYPES = ['stain_removal', 'greying', 'yellowing', 'malodor', 'color_fastness', 'dishwash', 'surface_cleaning', 'other'];
const METRICS = ['sri', 'stain_delta_e', 'redeposition_delta_e', 'wi', 'wi_delta', 'yi', 'yi_delta',
  'malodor_rating', 'color_delta_e', 'spotting', 'filming', 'gloss', 'gloss_delta', 'cleaning_pct', 'other'];
const FABRICS = ['cotton', 'poly_cotton', 'polyester', 'other'];
const CATS = ['laundry_sheets', 'laundry_detergent', 'dish_tabs', 'stain_remover', 'toilet', 'multi_surface', 'scent_booster', 'other'];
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
      is_control: { type: 'boolean', description: 'true for a blank or reference treatment that is not a product, e.g. "Water Control" or "Water only"' },
      is_ours: { type: 'boolean', description: "true when the product is the client's own (the report was prepared for them and it carries their brand or a version code)" },
      brand: s, product_name: { ...s, description: 'name without brand' }, version_label: { ...s, description: 'version or formula code in the name, e.g. V-24' },
      category: { type: 'string', enum: CATS },
      match_program_id: { ...s, description: 'id from the programs list when this is clearly that product (ours only)' },
      match_product_id: { ...s, description: 'id from the product cards list when this is the same product' },
      match_confidence: { ...n, description: '0-1 for the chosen match' }, match_reason: s,
    } } },
    results: { type: 'array', description: 'One row per number, as a compact array: [sample, metric, item, substrate, fabric, cycle, value, std_dev, unit_or_label]. sample is the 0-based index into samples. metric is one of: ' + METRICS.join(', ') + '. item is the stain, malodor, dye or soil (e.g. "Grass", "Garlic Oil", "Red Reactive Dye/Cotton", "DM-06 Cheese, baked") or null. substrate is the fabric, dye fabric or surface as named in the report, or null. fabric is one of ' + FABRICS.join(', ') + ' or null. cycle is the wash cycle number (0 for virgin/initial/unwashed) or null. value is the number. std_dev is the standard deviation or null. unit_or_label is the unit when not obvious (e.g. "GU", "%") or, for metric other, the lab\'s name for the measure; otherwise null.',
      items: { type: 'array', items: { type: ['string', 'number', 'null'] } } },
  } },
};

function systemPrompt(programs, products) {
  return `You read third-party laundry and cleaning lab reports for Earth Breeze's product team and turn them into structured data.

Read every results table. Record one result per number, as a compact row (see the results field):
- Stain removal (ASTM D4265 and similar): per stain, "sri" (Stain Removal Index, 0-100, higher is better) and "stain_delta_e" (colour difference left after washing). Record the fabric the stains were on. Do not record the report's totals; they are recomputed.
- Soil redeposition Delta E on a white tracer: "redeposition_delta_e" (lower is better).
- Greying / whiteness (ASTM E313 whiteness index): "wi" per fabric per cycle, with cycle 0 for virgin/unwashed/initial, and "wi_delta" per fabric per cycle when the report gives it.
- Yellowing (yellowness index): "yi" and "yi_delta" the same way.
- Malodor (odor intensity panel ratings): "malodor_rating" per malodor, in stain (lower is better). Include the water/blank control as a sample with is_control true.
- Colour fastness: "color_delta_e" per dye/fabric swatch, in stain (lower is better). Don't record the totals.
- Dishwasher tests (ASTM D3556 spotting and filming): "spotting" and "filming" ratings per cycle (lower is better); dishwash monitor SRI on melamine etc. as "sri" with the soil in stain and the surface in substrate; stainless steel gloss as "gloss" (initial is cycle 0, final is the last cycle) and its drop as "gloss_delta"; black plastic Delta E as "stain_delta_e" with substrate "Black plastic".
- Surface cleaning efficiency (% soil removed): "cleaning_pct" with the surface in substrate.
- Anything else numeric: "other" with its label.
Set report_type: stain_removal, greying (whiteness/anti-redeposition), yellowing, malodor, color_fastness, dishwash (spotting, filming, gloss, dishware cleaning), surface_cleaning, or other. When pages repeat, record each value once.
Fabric: map to cotton, poly_cotton (any polyester/cotton blend), polyester or other, and keep the report's own name in substrate. Copy numbers exactly; include standard deviations.

Products: list each product tested. Earth Breeze is the client; its products carry the Earth Breeze name, a version or SKU code (e.g. "Laundry Sheets V-24", "L-06-LS-CF30S-R", "Internal Control"), or are supplier prototypes made for it (e.g. "Joyson 301B", "Sunstate 80N", "New Multi-Surface Cleaner"). Other brands are competitors (e.g. "A+H" is Arm & Hammer, Tide, Purex, Clean People, Blueland, Finish, Cascade, Mr. Clean). A water or blank control is not a product: set is_control.
Match each product to Helm's records when you are confident it is the same product:
- Our programs (match_program_id, ours only): ${programs.length ? programs.map((p) => `${p.id} = ${p.name}${p.category ? ` (${p.category})` : ''}`).join('; ') : 'none'}
- Product cards (match_product_id, ours or competitors): ${products.length ? products.map((p) => `${p.id} = ${p.brand ? p.brand + ' ' : ''}${p.name} [${p.category}${p.is_ours ? ', ours' : ''}]`).join('; ') : 'none'}
Give match_confidence (0-1) and a short reason; leave the match empty when unsure rather than guessing. Version codes in our product names go in version_label.
Then call submit_report once.`;
}

const ymdOrNull = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

// Tie a result's sample name back to a sample. Reports name products differently
// in different tables (lab codes, "A+H", the short name), so try the exact name,
// then any other name the sample has, then a name that contains the other, then
// the closest word overlap; a lone sample takes everything.
const norm = (v) => String(v || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const words = (v) => new Set(norm(v).split(' ').filter((w) => w.length > 1));
function sampleMatcher(samples) {
  const names = samples.map((x) => [x.key, [x.name, x.lab_code, x.product_name, x.brand && x.product_name ? `${x.brand} ${x.product_name}` : null, x.version_label].map(norm).filter(Boolean)]);
  const cache = new Map();
  const one = (keys) => (keys.length === 1 ? keys[0] : null);
  return (raw) => {
    if (samples.length === 1) return samples[0].key;
    const q = norm(raw); if (cache.has(q)) return cache.get(q);
    let key = null;
    if (q) {
      key = one(names.filter(([, ns]) => ns[0] === q).map(([k]) => k))
        ?? one(names.filter(([, ns]) => ns.includes(q)).map(([k]) => k))
        ?? (q.length >= 3 ? one(names.filter(([, ns]) => ns.some((n) => n.length >= 3 && (n.includes(q) || q.includes(n)))).map(([k]) => k)) : null);
      if (key == null) {
        const qw = words(raw); let best = 0; let hits = [];
        for (const [k, ns] of names) {
          const sc = Math.max(0, ...ns.map((n) => { const nw = words(n); const inter = [...qw].filter((w) => nw.has(w)).length; return inter / (Math.min(qw.size, nw.size) || 1); }));
          if (sc > best) { best = sc; hits = [k]; } else if (sc === best) hits.push(k);
        }
        key = best >= 0.5 ? one(hits) : null;
      }
    }
    cache.set(q, key); return key;
  };
}

// The model sometimes sends a nested array or object as a JSON string; accept both.
function parseMaybe(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } }
// Results come as compact rows [sample index, metric, item, substrate, fabric, cycle,
// value, std_dev, unit/label] to fit large reports in one pass; objects still work.
function rowToResult(r, samples) {
  if (!Array.isArray(r)) return r;
  const [si, metric, item, substrate, fabric, cycle, value, sd, extra] = r;
  const idx = Number(si); const smp = Number.isInteger(idx) ? samples[idx] : null;
  return { sample: smp ? smp.name : typeof si === 'string' ? si : null, metric, stain: item ?? null, substrate: substrate ?? null, fabric: fabric ?? null, cycle: cycle ?? null,
    value, std_dev: sd ?? null, unit: metric === 'other' ? null : extra ?? null, label: metric === 'other' ? extra ?? null : null };
}
function toolInput(raw) {
  const v = parseMaybe(raw); const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const arr = (x) => { const a = parseMaybe(x); return Array.isArray(a) ? a.map(parseMaybe).filter((r) => r && typeof r === 'object') : []; };
  const rep = parseMaybe(o.report); const samples = arr(o.samples);
  return { ...o, report: rep && typeof rep === 'object' ? { ...rep, conditions: parseMaybe(rep.conditions) } : {}, samples, results: arr(o.results).map((r) => rowToResult(r, samples)) };
}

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
      is_ours: !x.is_control && !!x.is_ours, is_control: !!x.is_control, brand: x.brand || null, product_name: x.product_name || null, version_label: x.version_label || null,
      category: CATS.includes(x.category) ? x.category : 'other', program_id: x.is_ours && !x.is_control ? prog : null, product_id: x.is_control ? null : prod,
      confidence: Math.max(0, Math.min(1, num(x.match_confidence) ?? 0)), reason: x.match_reason || null };
  });
  const find = sampleMatcher(samples);
  const results = []; let dropped = 0;
  for (const x of out.results || []) {
    const key = find(x.sample); const v = num(x.value);
    if (key == null || v == null || !METRICS.includes(x.metric)) { dropped++; continue; }
    results.push({ sample: key, metric: x.metric, label: x.label || null, fabric: FABRICS.includes(x.fabric) ? x.fabric : null, substrate: x.substrate || null,
      stain: x.stain || null, cycle: num(x.cycle) == null ? null : Math.round(num(x.cycle)), value: v, std_dev: num(x.std_dev), unit: x.unit || null });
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
      const doc = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 }, title: String(body.file_name || 'report.pdf').slice(0, 200) };
      const ask = `Read this lab report${body.program_id ? ` (uploaded from program ${body.program_id})` : ''} and submit everything with submit_report.`;
      const RETRY = 'Your submit_report call had no results. This report does have results tables (for example whiteness index or stain removal values by fabric and wash cycle). Call submit_report again with every number from those tables as its own item in the results array (a JSON array of row arrays, not a string). If pages repeat, record each value once.';
      let models = MODELS; let resp; let model; let out; let input; let info;
      for (let attempt = 0; attempt < 2; attempt++) {
        let lastErr; resp = null;
        for (const m of models) {
          try {
            // Stream so a long read (large reports) isn't cut off by the request timeout.
            resp = await (client.messages.stream ? (q) => client.messages.stream(q).finalMessage() : (q) => client.messages.create(q))({
              model: m, max_tokens: 32000, system: systemPrompt(programs || [], products || []),
              tools: [TOOL], tool_choice: { type: 'tool', name: 'submit_report' },
              messages: [{ role: 'user', content: [doc, { type: 'text', text: attempt ? `${ask}\n\n${RETRY}` : ask }] }],
            });
            model = m; models = MODELS.slice(MODELS.indexOf(m)); break;
          } catch (e) {
            lastErr = e;
            if (!(e?.status === 404 || /model/i.test(e?.message || ''))) throw e;
          }
        }
        if (!resp) throw lastErr || new Error('No model available');
        const use = (resp.content || []).find((c) => c.type === 'tool_use');
        info = { model, attempt, stop: resp.stop_reason, usage: resp.usage, ms: Date.now() - started };
        if (!use) { console.error('[plm-lab] no tool call', JSON.stringify(info)); continue; }
        input = toolInput(use.input);
        out = clean(input, programs || [], products || []);
        if (out.results.length || resp.stop_reason === 'max_tokens') break;
        console.error('[plm-lab] no usable results', JSON.stringify({ ...info, input_type: typeof use.input, keys: Object.keys(input), results_type: typeof (use.input || {}).results,
          samples: out.samples.length, raw_results: input.results.length, dropped: out.dropped, sample_names: out.samples.map((x) => x.name),
          result_names: [...new Set(input.results.map((r) => r && r.sample))].slice(0, 20) }));
      }
      if (!out) throw new Error("The report couldn't be read. Try again.");
      if (!out.results.length) {
        const raw = input.results.length;
        if (resp.stop_reason === 'max_tokens') return res.json({ success: false, error: 'That report has more results than can be read in one pass. Split the PDF into smaller parts and upload each.' });
        return res.json({ success: false, error: raw ? `Read ${raw} results but couldn't tie them to the products tested. Try again.` : 'No results tables were found in that PDF.' });
      }
      if (resp.stop_reason === 'max_tokens') out.truncated = true;
      console.log(JSON.stringify({ event: 'plm_lab_extract', model, samples: out.samples.length, results: out.results.length, dropped: out.dropped, ms: Date.now() - started }));
      return res.json({ success: true, ...out, model, usage: resp.usage || null });
    } catch (e) {
      console.error('[plm-lab]', e?.status || '', e?.message);
      return res.json({ success: false, error: e?.message || String(e) });
    }
  });
};

module.exports._internal = { clean, toolInput, systemPrompt, sampleMatcher, TOOL, METRICS, FABRICS };
