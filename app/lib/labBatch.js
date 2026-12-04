// Bulk lab upload: products across a batch of read reports, so each is mapped once.
// A product is the same across reports when the lab code matches (labs reuse a code
// for the same retained sample) or, for competitors, when the name matches. Our own
// samples only merge on lab code, because the same name is often a different version.
// Blank controls (water) are kept apart and never mapped.

export const normName = (v) => String(v || "").toLowerCase()
  .replace(/&/g, " and ").replace(/\bfree\s*(and|&)\s*gentle\b/g, "free gentle")
  .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

export function groupProducts(items) {
  const groups = []; const byCode = new Map(); const byName = new Map(); const sampleGroup = {};
  const add = (g, it, s) => {
    g.samples.push({ item: it.id, key: s.key });
    g.names.add(s.name); if (s.lab_code) g.codes.add(s.lab_code);
    g.reports.add(it.id);
    g.votesOurs += s.is_ours ? 1 : 0; g.votes += 1;
    if (!g.ai_prog && s.program_id) { g.ai_prog = s.program_id; g.confidence = s.confidence; g.reason = s.reason; }
    if (!g.ai_card && s.product_id) { g.ai_card = s.product_id; g.confidence = Math.max(g.confidence || 0, s.confidence || 0); g.reason = g.reason || s.reason; }
    if (!g.version_label && s.version_label) g.version_label = s.version_label;
    if (!g.brand && s.brand) g.brand = s.brand;
    if (!g.product_name && s.product_name) g.product_name = s.product_name;
    if (!g.category || g.category === "other") g.category = s.category || g.category;
    sampleGroup[`${it.id}:${s.key}`] = g.key;
  };
  for (const it of items) {
    for (const s of it.x?.samples || []) {
      const control = !!s.is_control;
      const nameKey = (control ? "ctl:" : "") + normName([s.brand, s.product_name].filter(Boolean).join(" ") || s.name);
      const code = !control && s.lab_code ? String(s.lab_code).trim().toUpperCase() : null;
      let g = (code && byCode.get(code)) || null;
      if (!g && (control || !s.is_ours)) g = byName.get(nameKey) || byName.get((control ? "ctl:" : "") + normName(s.name)) || null;
      if (!g) {
        g = { key: "g" + groups.length, control, names: new Set(), codes: new Set(), reports: new Set(), samples: [], votesOurs: 0, votes: 0, ai_prog: null, ai_card: null, confidence: null, reason: null, version_label: null, brand: null, product_name: null, category: null };
        groups.push(g);
      }
      add(g, it, s);
      if (code) byCode.set(code, g);
      if (control || !s.is_ours) { byName.set(nameKey, g); byName.set((control ? "ctl:" : "") + normName(s.name), g); }
    }
  }
  return { groups: groups.map((g) => ({ ...g, is_ours: !g.control && g.votesOurs * 2 >= g.votes && g.votesOurs > 0, names: [...g.names], codes: [...g.codes], n: g.reports.size })), sampleGroup };
}

// An existing card whose name is close enough to this product's.
const words = (v) => new Set(normName(v).split(" ").filter((w) => w.length > 1));
export function suggestCard(g, cards = []) {
  let best = null, bestScore = 0;
  for (const c of cards) {
    if (!!c.is_ours !== !!g.is_ours) continue;
    const cw = words(`${c.brand || ""} ${c.name}`);
    for (const n of g.names) {
      const nw = words(n); const inter = [...nw].filter((w) => cw.has(w)).length; const score = inter / Math.max(1, Math.min(nw.size, cw.size) + Math.abs(nw.size - cw.size) / 3);
      if (score > bestScore) { bestScore = score; best = c; }
    }
  }
  return bestScore >= 0.75 ? best.id : null;
}

// Initial editable mapping for each group.
export function initialMapping(g, { programId, cards } = {}) {
  if (g.control) return { control: true };
  const guess = !g.ai_card && !g.is_ours ? suggestCard(g, cards) : null;
  const brand = g.brand || (!g.is_ours ? String(g.names[0] || "").split(/\s+/)[0] : "Earth Breeze");
  return g.is_ours
    ? { is_ours: true, program_id: g.ai_prog || programId || "", version_label: g.version_label || "", product_id: g.ai_card || "", new_name: g.product_name || g.names[0], new_brand: g.brand || "Earth Breeze", new_cat: g.category || "other" }
    : { is_ours: false, program_id: "", version_label: "", product_id: g.ai_card || guess || "new", new_name: g.product_name || (g.brand ? g.names[0] : String(g.names[0] || "").split(/\s+/).slice(1).join(" ")) || g.names[0], new_brand: brand, new_cat: g.category || "other" };
}

// A mapping is ready when competitors have a card (existing or new with a name).
export const mappingReady = (m) => m.control || m.is_ours || (m.product_id && (m.product_id !== "new" || String(m.new_name || "").trim()));

// One new card per distinct brand + name, however many groups ask for it.
export const newCardKey = (m) => `${m.is_ours ? "o" : "c"}:${normName(m.new_brand)}|${normName(m.new_name)}`;
