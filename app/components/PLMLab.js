"use client";
// PLM → Lab results: third-party lab reports (stain removal, greying, yellowing...)
// uploaded as PDFs, read by AI into results per product, stain, fabric and wash
// cycle, matched to our programs (with a version) and to competitor product cards,
// and charted: SRI by stain, whiteness by fabric and cycle, and our versions over
// time against competitors.
import { useState, useEffect, useMemo, useCallback, Fragment } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callLab } from "../lib/rdAdvisor";
import { Icon, Chip, Modal, Seg } from "./work/ui";
import { groupProducts, initialMapping, mappingReady, newCardKey } from "../lib/labBatch";

const CATS = [["laundry_sheets", "Laundry sheets"], ["laundry_detergent", "Laundry detergent (pods, powder, liquid)"], ["dish_tabs", "Dish tabs"], ["stain_remover", "Stain remover"], ["toilet", "Toilet tablets"], ["multi_surface", "Multi-surface"], ["scent_booster", "Scent booster"], ["other", "Other"]];
export const LAB_TYPES = { stain_removal: "Stain removal", greying: "Greying / whiteness", yellowing: "Yellowing", malodor: "Malodor removal", color_fastness: "Colour fastness", dishwash: "Dishwasher performance", surface_cleaning: "Surface cleaning", other: "Other test" };
// What each measure is, and which way is better.
const META = {
  sri: { name: "Stain removal index", short: "SRI", hi: true, scale: "0–100" },
  stain_delta_e: { name: "Colour difference left (Delta E)", short: "Delta E", hi: false },
  redeposition_delta_e: { name: "Soil redeposition (Delta E)", short: "Redeposition ΔE", hi: false },
  malodor_rating: { name: "Perceived malodor intensity", short: "Malodor rating", hi: false },
  color_delta_e: { name: "Colour change after washing (Delta E)", short: "Colour ΔE", hi: false },
  spotting: { name: "Spotting (ASTM D3556)", short: "Spotting", hi: false, scale: "1–5" },
  filming: { name: "Filming (ASTM D3556)", short: "Filming", hi: false, scale: "1–5" },
  gloss: { name: "Gloss (GU)", short: "Gloss", hi: true },
  gloss_delta: { name: "Gloss lost (GU)", short: "Gloss lost", hi: false },
  cleaning_pct: { name: "Cleaning efficiency (%)", short: "Cleaning %", hi: true },
  wi: { name: "Whiteness index", short: "WI", hi: true }, wi_delta: { name: "Whiteness change", short: "WI change", hi: true },
  yi: { name: "Yellowness index", short: "YI", hi: false }, yi_delta: { name: "Yellowness change", short: "YI change", hi: false },
  other: { name: "Other", short: "Other", hi: null },
};
const CONTROL_COL = "#a3a3a3";
const FABRIC = { cotton: "Cotton", poly_cotton: "Poly-cotton", polyester: "Polyester", other: "Other fabric" };
const FABRIC_ORDER = ["cotton", "poly_cotton", "polyester", "other"];
const OURS_COL = ["#2563eb", "#0d9488", "#16a34a"];
const THEIR_COL = ["#e4572e", "#8b5cf6", "#d97706", "#64748b", "#0891b2", "#db2777"];
const fmtD = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const f1 = (v, d = 1) => (v == null || !isFinite(v) ? "—" : Number(v).toFixed(d));
const signed = (v, d = 1) => (v == null || !isFinite(v) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const normStain = (s) => String(s || "").toLowerCase().replace(/colou?red/g, "colored").replace(/[^a-z0-9]+/g, " ").trim();

// ───────────────────────── data ─────────────────────────
// Everything for the reports that touch a program or a product card: the reports,
// all their samples (so competitors in the same test come along) and results.
export function useLabData({ orgId, programId, productId, all } = {}) {
  const [d, setD] = useState(null); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!orgId) return; let alive = true;
    (async () => {
      let reportIds = null;
      if (!all) {
        let q = supabase.from("plm_lab_samples").select("report_id").eq("org_id", orgId);
        q = programId ? q.eq("program_id", programId) : q.eq("product_id", productId);
        const { data } = await q; reportIds = [...new Set((data || []).map((x) => x.report_id))];
        if (!reportIds.length) { if (alive) setD({ reports: [], samples: [], results: [], products: [] }); return; }
      }
      let rq = supabase.from("plm_lab_reports").select("*").eq("org_id", orgId).order("reported_on", { ascending: false, nullsFirst: false });
      if (reportIds) rq = rq.in("id", reportIds);
      const { data: reports } = await rq; const ids = (reports || []).map((r) => r.id);
      if (!ids.length) { if (alive) setD({ reports: [], samples: [], results: [], products: [] }); return; }
      const [s, r, p, g] = await Promise.all([
        supabase.from("plm_lab_samples").select("*").in("report_id", ids).order("sort"),
        supabase.from("plm_lab_results").select("id,report_id,sample_id,metric,label,fabric,substrate,stain,cycle,value,std_dev,unit").in("report_id", ids).limit(20000),
        supabase.from("plm_review_products").select("id,name,brand,category,is_ours,program_id").eq("org_id", orgId),
        supabase.from("plm_programs").select("id,name").eq("org_id", orgId).is("deleted_at", null),
      ]);
      if (alive) setD({ reports: reports || [], samples: s.data || [], results: r.data || [], products: p.data || [], programs: g.data || [] });
    })();
    return () => { alive = false; };
  }, [orgId, programId, productId, all, tick]);
  return [d, reload];
}

// The label a sample shows under: our version, or the competitor card's name.
function sampleLabel(s, products, programs) {
  if (s.is_control) return s.name;
  const card = products?.find((p) => p.id === s.product_id);
  if (s.is_ours) { const prog = programs?.find((p) => p.id === s.program_id); return s.version_label ? `${prog ? prog.name + " " : ""}${s.version_label}`.trim() : prog?.name || card?.name || s.name; }
  return card ? `${card.brand ? card.brand + " " : ""}${card.name}` : s.name;
}
// Short name for tight spots: our version, or the competitor's brand.
function shortLabel(s, products) {
  if (s.is_control) return s.name.replace(/\s*control\s*/i, "") || "Control";
  if (s.is_ours) return s.version_label || "Ours";
  const card = products?.find((p) => p.id === s.product_id); return card?.brand || (card?.name || s.name).split(/\s+/).slice(0, 2).join(" ");
}
function colorFor(samples) {
  let o = 0, t = 0; const m = {};
  for (const s of samples) m[s.id] = s.is_control ? CONTROL_COL : s.is_ours ? OURS_COL[o++ % OURS_COL.length] : THEIR_COL[t++ % THEIR_COL.length];
  return m;
}
const rank = (s) => (s.is_control ? 2 : s.is_ours ? 0 : 1);
const ordered = (samples) => [...samples].sort((a, b) => rank(a) - rank(b) || (a.sort || 0) - (b.sort || 0));
const itemOf = (r) => r.stain || r.substrate || null;

// Headline numbers for one sample in one report.
function keyStats(results, sampleId) {
  const r = results.filter((x) => x.sample_id === sampleId); const out = {};
  const sri = r.filter((x) => x.metric === "sri"); if (sri.length) { out.avg_sri = mean(sri.map((x) => +x.value)); out.n_stains = sri.length; out.total_sri = sri.reduce((a, x) => a + +x.value, 0); }
  const rd = r.find((x) => x.metric === "redeposition_delta_e"); if (rd) out.redep = +rd.value;
  for (const m of ["malodor_rating", "color_delta_e", "spotting", "filming", "cleaning_pct", "gloss_delta"]) { const v = r.filter((x) => x.metric === m).map((x) => +x.value); if (v.length) out[m] = mean(v); }
  for (const [m, key] of [["wi", "wi"], ["yi", "yi"]]) {
    const byFab = {};
    for (const x of r.filter((y) => y.metric === m + "_delta" && y.cycle != null)) { const f = x.fabric || "other"; if (!byFab[f] || x.cycle > byFab[f].cycle) byFab[f] = { cycle: x.cycle, v: +x.value }; }
    // No delta table: work it out from the readings (last cycle minus before washing).
    for (const f of new Set(r.filter((y) => y.metric === m).map((y) => y.fabric || "other"))) {
      if (byFab[f]) continue;
      const pts = r.filter((y) => y.metric === m && (y.fabric || "other") === f && y.cycle != null).sort((a, b) => a.cycle - b.cycle);
      if (pts.length >= 2 && pts[0].cycle === 0) byFab[f] = { cycle: pts[pts.length - 1].cycle, v: +pts[pts.length - 1].value - +pts[0].value };
    }
    if (Object.keys(byFab).length) out[key + "_delta"] = byFab;
  }
  return out;
}

// ───────────────────────── charts ─────────────────────────
function Legend({ items }) {
  return <div className="lab-legend">{items.map((it) => <span key={it.id}><i style={{ background: it.col }} />{it.label}{it.ours && <em>ours</em>}</span>)}</div>;
}

// One measure per item (stain, malodor, dye, soil): one bar per product, sorted to
// show where we lead or trail. Controls are drawn in grey and left out of the gap.
const ITEM_WORD = { sri: "Stain", stain_delta_e: "Stain", malodor_rating: "Malodor", color_delta_e: "Dye / fabric", cleaning_pct: "Surface" };
function ItemChart({ samples, results, labels, cols, short, metrics }) {
  const avail = metrics.filter((m) => new Set(results.filter((r) => r.metric === m && itemOf(r)).map((r) => normStain(itemOf(r)))).size >= 2);
  const [pick, setMetric] = useState(avail[0]); const [sort, setSort] = useState("gap");
  const metric = avail.includes(pick) ? pick : avail[0];
  const S = ordered(samples); const others = S.filter((s) => !s.is_ours && !s.is_control);
  // Compare our newest version, not the internal control, when both were tested.
  const oursAll = S.filter((s) => s.is_ours); const lead = oursAll.filter((s) => !/control/i.test(s.version_label || s.name)).slice(-1)[0] || oursAll[0]; const ours = lead ? [lead] : [];
  const meta = META[metric] || META.other; const hiBetter = meta.hi !== false; const word = ITEM_WORD[metric] || "Item";
  const rows = useMemo(() => {
    const m = new Map();
    for (const x of results.filter((r) => r.metric === metric && itemOf(r))) {
      const k = normStain(itemOf(x)); if (!m.has(k)) m.set(k, { stain: itemOf(x), i: m.size, v: {} });
      m.get(k).v[x.sample_id] = { v: +x.value, sd: x.std_dev != null ? +x.std_dev : null };
    }
    const arr = [...m.values()].map((row) => {
      const o = ours.length ? row.v[ours[0].id]?.v : null; const t = others.map((s) => row.v[s.id]?.v).filter((v) => v != null);
      const best = t.length ? (hiBetter ? Math.max(...t) : Math.min(...t)) : null;
      return { ...row, gap: o != null && best != null ? (hiBetter ? o - best : best - o) : null };
    });
    if (sort === "gap") arr.sort((a, b) => (b.gap ?? -1e9) - (a.gap ?? -1e9)); else if (sort === "low") arr.sort((a, b) => (a.gap ?? 1e9) - (b.gap ?? 1e9)); else arr.sort((a, b) => a.i - b.i);
    return arr;
  }, [results, metric, sort, samples]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!metric || !rows.length) return null;
  const max = Math.max(...rows.flatMap((r) => Object.values(r.v).map((x) => x.v)), hiBetter && metric === "sri" ? 10 : 0.5) * 1.05;
  const competing = S.filter((s) => !s.is_control);
  const summary = S.map((s) => { const vals = rows.map((r) => r.v[s.id]?.v).filter((v) => v != null); return { s, avg: mean(vals), total: vals.reduce((a, v) => a + v, 0), n: vals.length, wins: s.is_control ? null : rows.filter((r) => { const all = competing.map((c) => r.v[c.id]?.v).filter((v) => v != null); if (all.length < 2) return false; const b = hiBetter ? Math.max(...all) : Math.min(...all); return r.v[s.id]?.v === b; }).length }; });
  const redep = metric === "sri" ? S.map((s) => ({ s, v: results.find((r) => r.sample_id === s.id && r.metric === "redeposition_delta_e")?.value })).filter((x) => x.v != null) : [];
  const wins = rows.filter((r) => r.gap > 0).length; const losses = rows.filter((r) => r.gap < 0).length;
  const dir = hiBetter ? "higher is better" : "lower is better";
  return <div className="lab-block">
    <div className="lab-bh"><b>{meta.name} by {word.toLowerCase()}</b><span className="lab-sub">{dir}</span><span className="sp" />
      {avail.length > 1 && <Seg value={metric} options={avail.map((m) => [m, META[m]?.short || m])} onChange={setMetric} />}
      <Seg value={sort} options={[["gap", "Our lead first"], ["low", "Our gap first"], ["report", "Report order"]]} onChange={setSort} /></div>
    <div className="lab-kpis">{summary.map(({ s, avg, total, n, wins: w }) => <div key={s.id} className="lab-kpi" style={{ borderColor: cols[s.id] }}>
      <span>{labels[s.id]}</span><b>{f1(avg, metric === "malodor_rating" || metric === "color_delta_e" ? 2 : 1)}</b><small>average {meta.short}{metric === "sri" || metric === "color_delta_e" ? ` · total ${f1(total)}` : ""}{w != null ? ` · best on ${w} of ${n}` : " · control"}</small></div>)}
      {redep.length > 0 && <div className="lab-kpi plain"><span>Soil redeposition (Delta E, lower is better)</span><b style={{ fontSize: 15 }}>{redep.map((x) => `${short[x.s.id]} ${f1(x.v, 2)}`).join(" · ")}</b><small>{redep.length > 1 ? (Math.max(...redep.map((x) => x.v)) - Math.min(...redep.map((x) => x.v)) < 1 ? "Under 1.0: not visible to the eye" : "") : ""}</small></div>}
    </div>
    {ours.length > 0 && others.length > 0 && <div className="lab-note">{labels[ours[0].id]} is better on <b>{wins}</b> of {rows.length} and trails on <b>{losses}</b>{rows[0]?.gap > 0 ? `; biggest lead: ${rows[0].stain} (${signed(rows[0].gap, metric === "sri" ? 1 : 2)})` : ""}.</div>}
    <Legend items={S.map((s) => ({ id: s.id, col: cols[s.id], label: labels[s.id], ours: s.is_ours }))} />
    <div className="lab-rows">
      <div className="lab-row head"><span>{word}</span><span>{meta.short}{meta.scale ? ` (${meta.scale})` : ""}, {dir}</span>{ours.length > 0 && others.length > 0 && <span className="lab-gap">Ours vs best other</span>}</div>
      {rows.map((r) => <div key={r.stain} className="lab-row">
        <span className="lab-stain" title={r.stain}>{r.stain}</span>
        <span className="lab-bars">{S.map((s) => { const x = r.v[s.id]; return <span key={s.id} className="lab-bar" title={`${labels[s.id]}: ${x ? f1(x.v, 2) : "—"}${x?.sd != null ? ` ± ${f1(x.sd, 2)}` : ""}`}>
          <i style={{ width: x ? `${Math.max(0.5, (x.v / max) * 100)}%` : 0, background: cols[s.id] }} /><em>{x ? f1(x.v, metric === "sri" || metric === "cleaning_pct" ? 1 : 2) : "—"}</em></span>; })}</span>
        {ours.length > 0 && others.length > 0 && <span className="lab-gap" style={{ color: r.gap > 0.05 * (metric === "sri" ? 10 : 1) ? "var(--green)" : r.gap < -0.05 * (metric === "sri" ? 10 : 1) ? "var(--coral)" : "var(--ink3)" }}>{signed(r.gap, metric === "sri" ? 1 : 2)}</span>}
      </div>)}
    </div>
  </div>;
}

// Whiteness (or yellowness) by fabric over wash cycles, one line per product, plus
// the change after the last cycle.
function CycleChart({ samples, results, labels, cols, metric }) {
  const S = ordered(samples); const isWI = metric === "wi"; const name = isWI ? "Whiteness index" : "Yellowness index";
  const fabrics = FABRIC_ORDER.filter((f) => results.some((r) => (r.metric === metric || r.metric === metric + "_delta") && (r.fabric || "other") === f));
  if (!fabrics.length) return null;
  const series = (f, s) => {
    const raw = results.filter((r) => r.sample_id === s.id && r.metric === metric && (r.fabric || "other") === f && r.cycle != null).map((r) => ({ c: r.cycle, v: +r.value, sd: r.std_dev }));
    if (raw.length) return { pts: raw.sort((a, b) => a.c - b.c), delta: false };
    const d = results.filter((r) => r.sample_id === s.id && r.metric === metric + "_delta" && (r.fabric || "other") === f && r.cycle != null).map((r) => ({ c: r.cycle, v: +r.value }));
    return { pts: [{ c: 0, v: 0 }, ...d].sort((a, b) => a.c - b.c), delta: true };
  };
  const ks = Object.fromEntries(S.map((s) => [s.id, keyStats(results, s.id)[metric + "_delta"] || {}]));
  return <div className="lab-block">
    <div className="lab-bh"><b>{name} by fabric and wash cycle</b><span className="sp" /><span className="lab-sub">{isWI ? "Higher is whiter; a smaller drop means less greying" : "Lower is better; a smaller rise means less yellowing"}</span></div>
    <Legend items={S.map((s) => ({ id: s.id, col: cols[s.id], label: labels[s.id], ours: s.is_ours }))} />
    <div className="lab-multi">{fabrics.map((f) => {
      const ser = S.map((s) => ({ s, ...series(f, s) })).filter((x) => x.pts.length);
      const all = ser.flatMap((x) => x.pts.map((p) => p.v)); const cs = [...new Set(ser.flatMap((x) => x.pts.map((p) => p.c)))].sort((a, b) => a - b);
      if (!all.length) return null;
      let lo = Math.min(...all), hi = Math.max(...all); const pad = Math.max(0.5, (hi - lo) * 0.12); lo -= pad; hi += pad;
      const W = 300, H = 170, L = 34, R = 26, T = 10, B = 24; const x = (c) => L + (cs.length < 2 ? (W - L - R) / 2 : ((c - cs[0]) / (cs[cs.length - 1] - cs[0])) * (W - L - R)); const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
      const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
      return <div key={f} className="lab-mini">
        <div className="lab-mini-h">{FABRIC[f]}{ser[0]?.delta && <small> · change from before washing</small>}</div>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name}, ${FABRIC[f]}`}>
          {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L - 5} y={y(t) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--ink3)">{f1(t)}</text></g>)}
          {cs.map((c) => <text key={c} x={x(c)} y={H - 7} textAnchor="middle" fontSize="9.5" fill="var(--ink3)">{c === 0 ? "Before" : `Cycle ${c}`}</text>)}
          {ser.map(({ s, pts }) => <g key={s.id}>
            <polyline fill="none" stroke={cols[s.id]} strokeWidth="2" points={pts.map((p) => `${x(p.c)},${y(p.v)}`).join(" ")} />
            {pts.map((p) => <circle key={p.c} cx={x(p.c)} cy={y(p.v)} r="3.2" fill={cols[s.id]} stroke="var(--surface)" strokeWidth="1.5"><title>{`${labels[s.id]} · ${p.c === 0 ? "before washing" : "cycle " + p.c}: ${f1(p.v)}${p.sd != null ? " ± " + f1(p.sd, 2) : ""}`}</title></circle>)}
          </g>)}
        </svg>
        <div className="lab-mini-f">{S.filter((s) => ks[s.id][f]).map((s) => <span key={s.id}><i style={{ background: cols[s.id] }} />{signed(ks[s.id][f].v)} <small>by cycle {ks[s.id][f].cycle}</small></span>)}</div>
      </div>;
    })}</div>
  </div>;
}

// Measures without a per-item breakdown (spotting and filming by cycle, gloss,
// black plastic, cleaning %, anything else): one row each, best value in bold.
const TABLE_ORDER = ["spotting", "filming", "gloss", "gloss_delta", "stain_delta_e", "cleaning_pct", "redeposition_delta_e", "malodor_rating", "color_delta_e", "other"];
function MeasureTable({ samples, results, labels, skip }) {
  const rows = results.filter((r) => !skip(r)); if (!rows.length) return null;
  const S = ordered(samples); const comp = S.filter((s) => !s.is_control);
  const keyOf = (x) => [x.metric === "other" ? x.label : META[x.metric]?.short || x.metric, x.substrate && x.substrate !== x.stain ? x.substrate : null, x.stain, x.cycle != null ? (x.metric === "gloss" && x.cycle === 0 ? "initial" : `cycle ${x.cycle}`) : null].filter(Boolean).join(" · ");
  const keys = []; const seen = new Set();
  for (const x of [...rows].sort((a, b) => TABLE_ORDER.indexOf(a.metric) - TABLE_ORDER.indexOf(b.metric))) { const k = keyOf(x); if (!seen.has(k)) { seen.add(k); keys.push({ k, metric: x.metric, unit: x.unit }); } }
  return <div className="lab-block"><div className="lab-bh"><b>Results</b><span className="lab-sub">Best value in each row in bold</span></div>
    <div className="lab-tw"><table className="lab-t"><thead><tr><th>Measure</th>{S.map((s) => <th key={s.id}>{labels[s.id]}</th>)}</tr></thead>
      <tbody>{keys.map(({ k, metric, unit }) => { const vals = S.map((s) => rows.find((x) => x.sample_id === s.id && keyOf(x) === k));
        const hi = META[metric]?.hi; const nums = vals.map((r, i) => (r && !S[i].is_control ? +r.value : null)).filter((v) => v != null);
        const best = hi == null || nums.length < 2 ? null : hi ? Math.max(...nums) : Math.min(...nums);
        return <tr key={k}><td>{k}{unit ? <small style={{ color: "var(--ink3)" }}> {unit}</small> : null}{hi != null && <small style={{ color: "var(--ink3)" }}> · {hi ? "higher" : "lower"} is better</small>}</td>
          {vals.map((r, i) => <td key={S[i].id} style={{ fontWeight: r && best != null && +r.value === best && !S[i].is_control ? 700 : 400 }}>{r ? f1(r.value, 2) : "—"}{r?.std_dev != null && <small style={{ color: "var(--ink3)" }}> ± {f1(r.std_dev, 2)}</small>}</td>)}</tr>; })}</tbody></table></div></div>;
}

const ITEM_SETS = [["sri", "stain_delta_e"], ["malodor_rating"], ["color_delta_e"], ["cleaning_pct"]];
export function ReportCharts({ report, samples, results, products, programs }) {
  const S = samples.filter((s) => s.report_id === report.id); const R = results.filter((r) => r.report_id === report.id);
  const labels = Object.fromEntries(S.map((s) => [s.id, sampleLabel(s, products, programs)])); const cols = colorFor(ordered(S));
  const short = Object.fromEntries(S.map((s) => [s.id, shortLabel(s, products)]));
  const itemCharted = (r) => ITEM_SETS.some((set) => set.includes(r.metric)) && !!itemOf(r) && new Set(R.filter((x) => x.metric === r.metric && itemOf(x)).map((x) => normStain(itemOf(x)))).size >= 2;
  const has = (m) => R.some((r) => r.metric === m);
  const skip = (r) => itemCharted(r) || ["wi", "wi_delta", "yi", "yi_delta"].includes(r.metric) || (r.metric === "redeposition_delta_e" && R.some((x) => x.metric === "sri" && itemOf(x)));
  return <div className="lab-charts">
    {ITEM_SETS.map((set) => R.some((r) => set.includes(r.metric) && itemCharted(r)) && <ItemChart key={set[0]} samples={S} results={R} labels={labels} cols={cols} short={short} metrics={set} />)}
    {(has("wi") || has("wi_delta")) && <CycleChart samples={S} results={R} labels={labels} cols={cols} metric="wi" />}
    {(has("yi") || has("yi_delta")) && <CycleChart samples={S} results={R} labels={labels} cols={cols} metric="yi" />}
    <MeasureTable samples={S} results={R} labels={labels} skip={skip} />
  </div>;
}

function Conditions({ c }) {
  const items = [["Temperature", c.temperature], ["Washer", c.washer], ["Setting", c.wash_setting], ["Water", c.water_hardness], ["Cycles", c.wash_cycles], ["Ballast", c.ballast], ["Dryer", c.dryer], ["Instrument", c.instrument], ["Notes", c.notes]].filter(([, v]) => v != null && v !== "");
  if (!items.length) return null;
  return <div className="lab-cond">{items.map(([k, v]) => <span key={k}><small>{k}</small>{String(v)}</span>)}</div>;
}

export function ReportModal({ report, data, onClose, onDeleted }) {
  const [url, setUrl] = useState(null); const [sure, setSure] = useState(false);
  const S = data.samples.filter((s) => s.report_id === report.id);
  const open = async () => { if (!report.file_path) return; const { data: s } = await supabase.storage.from("lab-reports").createSignedUrl(report.file_path, 3600); if (s?.signedUrl) { setUrl(s.signedUrl); window.open(s.signedUrl, "_blank", "noopener"); } };
  const del = async () => { if (!sure) { setSure(true); return; } await supabase.from("plm_lab_reports").delete().eq("id", report.id); if (report.file_path) await supabase.storage.from("lab-reports").remove([report.file_path]); onDeleted?.(); onClose(); };
  return <Modal title={report.title} onClose={onClose} width={1040} footer={<>
    <button className={"hw-btn" + (sure ? " danger" : " ghost")} onClick={del}><Icon name="trash" size={14} />{sure ? "Click again to delete this report" : "Delete"}</button>
    <span style={{ flex: 1 }} />
    {report.file_path && <button className="hw-btn" onClick={open}><Icon name="download" size={14} />Open the PDF</button>}
    {url && <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>link</a>}
  </>}>
    <div className="lab-meta">
      <Chip t="blue">{LAB_TYPES[report.report_type] || report.report_type}</Chip>
      {report.lab && <span>{report.lab}{report.lab_project_id ? ` · project ${report.lab_project_id}` : ""}</span>}
      {report.standard && <span>{report.standard}</span>}
      <span>Tested {fmtD(report.tested_on)} · reported {fmtD(report.reported_on)}</span>
    </div>
    {report.summary && <p className="lab-summary">{report.summary}</p>}
    <Conditions c={report.conditions || {}} />
    <div className="lab-samples">{ordered(S).map((s) => <div key={s.id}><b>{sampleLabel(s, data.products, data.programs)}</b>{s.is_ours && <Chip t="teal">Ours</Chip>}{s.is_control && <Chip t="slate">Control</Chip>}
      <small>As tested: {s.name}{s.lab_code ? ` · ${s.lab_code}` : ""}{s.lot ? ` · lot ${s.lot}` : ""}{s.dose ? ` · ${s.dose}` : ""}</small></div>)}</div>
    <ReportCharts report={report} samples={data.samples} results={data.results} products={data.products} programs={data.programs} />
  </Modal>;
}

// ───────────────────────── reports list ─────────────────────────
function ReportList({ data, onOpen }) {
  if (!data.reports.length) return <div className="lab-empty">No lab reports yet. Upload a PDF and the results are read into Helm.</div>;
  return <div className="lab-list">{data.reports.map((r) => {
    const S = ordered(data.samples.filter((s) => s.report_id === r.id));
    const oursAll = S.filter((s) => s.is_ours); const ours = oursAll.filter((s) => !/control/i.test(s.version_label || s.name)).slice(-1)[0] || oursAll[0]; const st = ours ? keyStats(data.results.filter((x) => x.report_id === r.id), ours.id) : {};
    const comp = S.filter((s) => !s.is_ours && !s.is_control).map((s) => keyStats(data.results.filter((x) => x.report_id === r.id), s.id));
    const vs = (k, d = 1) => (comp.some((c) => c[k] != null) ? ` vs ${comp.filter((c) => c[k] != null).map((c) => f1(c[k], d)).join(" / ")}` : "");
    const line = st.avg_sri != null ? `Avg SRI ${f1(st.avg_sri)}${vs("avg_sri")}`
      : st.wi_delta ? `Whiteness change ${Object.entries(st.wi_delta).map(([f, x]) => `${FABRIC[f]} ${signed(x.v)}`).join(", ")}`
      : st.malodor_rating != null ? `Avg malodor ${f1(st.malodor_rating, 2)}${vs("malodor_rating", 2)} (lower is better)`
      : st.color_delta_e != null ? `Avg colour ΔE ${f1(st.color_delta_e, 2)}${vs("color_delta_e", 2)} (lower is better)`
      : st.cleaning_pct != null ? `Cleaning ${f1(st.cleaning_pct)}%${vs("cleaning_pct")}`
      : st.spotting != null ? `Spotting ${f1(st.spotting)} · filming ${f1(st.filming)}` : "";
    return <button key={r.id} className="lab-li" onClick={() => onOpen(r)}>
      <span className="lab-li-d">{fmtD(r.reported_on || r.created_at)}</span>
      <span className="lab-li-m"><b>{r.title}</b><small>{[LAB_TYPES[r.report_type], r.lab].filter(Boolean).join(" · ")}</small></span>
      <span className="lab-li-p">{S.filter((s) => !s.is_control).map((s) => <Chip key={s.id} t={s.is_ours ? "teal" : "slate"}>{sampleLabel(s, data.products, data.programs)}</Chip>)}</span>
      <span className="lab-li-k">{line}</span>
    </button>;
  })}</div>;
}

// ───────────────────────── versions over time ─────────────────────────
// One row per test of one of our versions, with the best competitor in that same test.
function VersionTracker({ data, programId }) {
  const rows = [];
  for (const r of [...data.reports].sort((a, b) => String(a.reported_on || a.created_at).localeCompare(String(b.reported_on || b.created_at)))) {
    const S = data.samples.filter((s) => s.report_id === r.id); const R = data.results.filter((x) => x.report_id === r.id);
    const comp = S.filter((s) => !s.is_ours && !s.is_control).map((s) => ({ s, k: keyStats(R, s.id) }));
    for (const o of S.filter((s) => s.is_ours && (!programId || s.program_id === programId))) rows.push({ r, s: o, k: keyStats(R, o.id), comp });
  }
  if (!rows.length) return null;
  const fabrics = FABRIC_ORDER.filter((f) => rows.some((x) => x.k.wi_delta?.[f]));
  const extra = [["malodor_rating", "Avg malodor", 2], ["color_delta_e", "Avg colour ΔE", 2], ["cleaning_pct", "Cleaning %", 1], ["spotting", "Spotting", 1], ["filming", "Filming", 1]].filter(([k]) => rows.some((x) => x.k[k] != null));
  const bestComp = (row, fn, hi) => { const v = row.comp.map((c) => fn(c.k)).filter((x) => x != null); return v.length ? (hi ? Math.max(...v) : Math.min(...v)) : null; };
  const cell = (v, c, hi, d = 1) => <td><b>{f1(v, d)}</b>{c != null && v != null && <small style={{ color: (hi ? v - c : c - v) > 0.05 ? "var(--green)" : (hi ? v - c : c - v) < -0.05 ? "var(--coral)" : "var(--ink3)" }}> vs {f1(c, d)}</small>}</td>;
  const sriPts = rows.filter((x) => x.k.avg_sri != null);
  return <div className="lab-block">
    <div className="lab-bh"><b>Our versions over time</b><span className="sp" /><span className="lab-sub">Each row is one test. "vs" is the best competitor in the same test, the fair comparison when lab conditions differ between tests.</span></div>
    {sriPts.length >= 2 && <SriTrend pts={sriPts} bestComp={(row) => bestComp(row, (k) => k.avg_sri, true)} />}
    <div className="lab-tw"><table className="lab-t">
      <thead><tr><th>Reported</th><th>Version</th><th>Test</th><th>Avg SRI</th><th>Redeposition ΔE</th>{fabrics.map((f) => <th key={f}>WI change, {FABRIC[f].toLowerCase()}</th>)}{extra.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
      <tbody>{rows.slice().reverse().map((x) => <tr key={x.s.id}>
        <td>{fmtD(x.r.reported_on)}</td><td><b>{x.s.version_label || "—"}</b></td><td>{LAB_TYPES[x.r.report_type] || x.r.report_type}</td>
        {x.k.avg_sri != null ? cell(x.k.avg_sri, bestComp(x, (k) => k.avg_sri, true), true) : <td>—</td>}
        {x.k.redep != null ? cell(x.k.redep, bestComp(x, (k) => k.redep, false), false, 2) : <td>—</td>}
        {fabrics.map((f) => x.k.wi_delta?.[f] ? <td key={f}><b>{signed(x.k.wi_delta[f].v)}</b>{(() => { const c = bestComp(x, (k) => k.wi_delta?.[f]?.v, true); return c != null ? <small style={{ color: x.k.wi_delta[f].v - c > 0.05 ? "var(--green)" : x.k.wi_delta[f].v - c < -0.05 ? "var(--coral)" : "var(--ink3)" }}> vs {signed(c)}</small> : null; })()}</td> : <td key={f}>—</td>)}
        {extra.map(([k, , d]) => x.k[k] != null ? <Fragment key={k}>{cell(x.k[k], bestComp(x, (kk) => kk[k], META[k].hi), META[k].hi, d)}</Fragment> : <td key={k}>—</td>)}
      </tr>)}</tbody>
    </table></div>
  </div>;
}

function SriTrend({ pts, bestComp }) {
  const W = 640, H = 160, L = 36, R = 16, T = 12, B = 28;
  const vals = pts.flatMap((p) => [p.k.avg_sri, bestComp(p)]).filter((v) => v != null); let lo = Math.min(...vals), hi = Math.max(...vals); const pad = Math.max(1, (hi - lo) * 0.15); lo -= pad; hi += pad;
  const x = (i) => L + (pts.length < 2 ? 0 : (i / (pts.length - 1)) * (W - L - R)); const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  return <div className="lab-trend"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Average SRI by version">
    {[lo + pad, (lo + hi) / 2, hi - pad].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L - 5} y={y(t) + 3.5} textAnchor="end" fontSize="10" fill="var(--ink3)">{f1(t)}</text></g>)}
    <polyline fill="none" stroke={OURS_COL[0]} strokeWidth="2" points={pts.map((p, i) => `${x(i)},${y(p.k.avg_sri)}`).join(" ")} />
    {pts.map((p, i) => { const c = bestComp(p); return <g key={p.s.id}>
      {c != null && <rect x={x(i) - 3.5} y={y(c) - 3.5} width="7" height="7" fill={THEIR_COL[0]}><title>{`Best competitor in this test: ${f1(c)}`}</title></rect>}
      <circle cx={x(i)} cy={y(p.k.avg_sri)} r="4" fill={OURS_COL[0]} stroke="var(--surface)" strokeWidth="1.5"><title>{`${p.s.version_label || "Ours"}: ${f1(p.k.avg_sri)}`}</title></circle>
      <text x={x(i)} y={H - 9} textAnchor="middle" fontSize="10" fill="var(--ink2)">{p.s.version_label || fmtD(p.r.reported_on)}</text></g>; })}
  </svg><div className="lab-legend"><span><i style={{ background: OURS_COL[0] }} />Our average SRI</span><span><i style={{ background: THEIR_COL[0], borderRadius: 1 }} />Best competitor in the same test</span></div></div>;
}

// ───────────────────────── upload, read and confirm ─────────────────────────
// Drop one or many PDFs (or a zip of them). Each is stored and read; then every
// product across the batch is mapped once (ours to a program and version,
// competitors to a product card), and all the reports are saved together.
const toB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(file); });
const isPdf = (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
async function expandFiles(list) {
  const out = [];
  for (const f of list) {
    if (/\.zip$/i.test(f.name) || f.type === "application/zip" || f.type === "application/x-zip-compressed") {
      const JSZip = (await import("jszip")).default; const zip = await JSZip.loadAsync(f);
      const entries = Object.values(zip.files).filter((e) => !e.dir && /\.pdf$/i.test(e.name) && !/(^|\/)(__MACOSX|\.)/.test(e.name));
      for (const e of entries) { const blob = await e.async("blob"); out.push(new File([blob], e.name.split("/").pop(), { type: "application/pdf" })); }
    } else if (isPdf(f)) out.push(f);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
const READ_AT_ONCE = 3;
const TYPE_OPTS = () => Object.entries(LAB_TYPES);

export function LabUpload({ programId, onClose, onSaved }) {
  const { orgId, user } = useAuth();
  const [st, setSt] = useState("pick"); const [items, setItems] = useState([]); const [err, setErr] = useState(null);
  const [programs, setPrograms] = useState([]); const [cards, setCards] = useState([]); const [forms, setForms] = useState({});
  const [map, setMap] = useState({}); const [saveLog, setSaveLog] = useState({}); const [drag, setDrag] = useState(false);
  useEffect(() => { if (!orgId) return;
    supabase.from("plm_programs").select("id,name,category").eq("org_id", orgId).is("deleted_at", null).order("name").then(({ data }) => setPrograms(data || []));
    supabase.from("plm_review_products").select("id,name,brand,category,is_ours,program_id").eq("org_id", orgId).order("name").then(({ data }) => setCards(data || [])); }, [orgId]);
  const loadForms = async (pid) => { if (!pid || forms[pid]) return; const { data } = await supabase.from("plm_formulations").select("id,name,version").eq("program_id", pid); setForms((f) => ({ ...f, [pid]: data || [] })); };
  const patchItem = (id, p) => setItems((v) => v.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const readOne = async (it) => {
    patchItem(it.id, { status: "reading", err: null });
    try {
      const path = `${orgId}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${it.file.name.replace(/[^\w.\-]+/g, "_")}`;
      const [up, b64] = await Promise.all([supabase.storage.from("lab-reports").upload(path, it.file, { contentType: "application/pdf" }), toB64(it.file)]);
      if (up.error) throw new Error(`Couldn't store the PDF: ${up.error.message}`);
      const r = await callLab({ action: "extract", pdf_base64: b64, file_name: it.file.name, program_id: programId || null });
      if (!r.success) { await supabase.storage.from("lab-reports").remove([path]); throw new Error(r.error || "The report couldn't be read."); }
      let dupe = null;
      if (r.report?.lab_project_id) {
        let q = supabase.from("plm_lab_reports").select("id,title,created_at,reported_on").eq("org_id", orgId).eq("lab_project_id", r.report.lab_project_id).eq("report_type", r.report.report_type);
        if (r.report.reported_on) q = q.eq("reported_on", r.report.reported_on);
        const { data } = await q.limit(1); dupe = data?.[0] || null;
      }
      patchItem(it.id, { status: "done", x: r, path, dupe, include: !dupe });
    } catch (e) { patchItem(it.id, { status: "error", err: e.message || String(e) }); }
  };
  const start = async (list) => {
    setErr(null);
    let files; try { files = await expandFiles(list); } catch (e) { setErr("Couldn't open that zip: " + (e.message || e)); return; }
    if (!files.length) { setErr("No PDFs found. Upload the lab reports as PDFs, or a zip of them."); return; }
    const its = files.map((f, i) => ({ id: "f" + i, file: f, status: "queued" }));
    setItems(its); setSt("reading");
    let next = 0; const worker = async () => { while (next < its.length) { const it = its[next++]; await readOne(it); } };
    await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, its.length) }, worker));
  };
  const retry = async (it) => { await readOne(it); };
  const retryAll = async () => { const failed = items.filter((x) => x.status === "error"); let next = 0; const worker = async () => { while (next < failed.length) await readOne(failed[next++]); }; await Promise.all(Array.from({ length: Math.min(READ_AT_ONCE, failed.length) }, worker)); };

  const done = items.filter((x) => x.status === "done"); const busy = items.some((x) => x.status === "reading" || x.status === "queued");
  const { groups, sampleGroup } = useMemo(() => groupProducts(done), [items]); // eslint-disable-line react-hooks/exhaustive-deps
  // Seed a mapping for groups we haven't seen; keep the user's edits for the rest.
  useEffect(() => {
    setMap((m) => { const n = { ...m }; let ch = false; for (const g of groups) if (!n[g.key]) { n[g.key] = initialMapping(g, { programId, cards }); ch = true; if (n[g.key].program_id) loadForms(n[g.key].program_id); } return ch ? n : m; });
  }, [groups, cards]); // eslint-disable-line react-hooks/exhaustive-deps
  const setM = (k, p) => setMap((m) => ({ ...m, [k]: { ...m[k], ...p } }));
  const included = done.filter((x) => x.include);
  const usedGroups = groups.filter((g) => g.samples.some((s) => included.some((it) => it.id === s.item)));
  const products = usedGroups.filter((g) => !g.control); const controls = usedGroups.filter((g) => g.control);
  const ready = included.length > 0 && products.every((g) => map[g.key] && mappingReady(map[g.key]));
  const nResults = included.reduce((a, it) => a + it.x.results.length, 0);

  const save = async () => {
    setSt("saving"); setErr(null); const log = {};
    try {
      // 1. New product cards, one per distinct brand + name.
      const made = {};
      for (const g of products) {
        const m = map[g.key]; if (m.product_id !== "new") continue; const k = newCardKey(m); if (made[k]) continue;
        const { data: c, error } = await supabase.from("plm_review_products").insert({ org_id: orgId, name: m.new_name.trim(), brand: m.new_brand || null, category: m.new_cat || "other", is_ours: !!m.is_ours, program_id: m.is_ours ? m.program_id || null : null, created_by: user?.id || null }).select("id").single();
        if (error) throw error; made[k] = c.id;
      }
      const cardOf = (m) => (m.product_id === "new" ? made[newCardKey(m)] : m.product_id || null);
      // 2. Each report with its samples and results.
      for (const it of included) {
        setSaveLog((l) => ({ ...l, [it.id]: "saving" }));
        try {
          const rp = it.x.report; const x = it.x;
          const { data: rep, error } = await supabase.from("plm_lab_reports").insert({ org_id: orgId, title: rp.title, lab: rp.lab, lab_project_id: rp.lab_project_id, report_type: rp.report_type, standard: rp.standard,
            conditions: rp.conditions || {}, tested_on: rp.tested_on, reported_on: rp.reported_on, summary: rp.summary, file_path: it.path, file_name: it.file.name,
            extracted: { model: x.model, samples: x.samples.length, results: x.results.length }, created_by: user?.id || null }).select().single();
          if (error) throw error;
          const ids = {};
          for (const [n, s] of x.samples.entries()) {
            const m = map[sampleGroup[`${it.id}:${s.key}`]] || {}; const ctl = !!m.control;
            const { data: row, error: se } = await supabase.from("plm_lab_samples").insert({ org_id: orgId, report_id: rep.id, name: s.name, is_ours: !ctl && !!m.is_ours, is_control: ctl,
              program_id: !ctl && m.is_ours ? m.program_id || null : null, version_label: !ctl && m.is_ours ? m.version_label || null : null, product_id: ctl ? null : cardOf(m),
              lab_code: s.lab_code, lot: s.lot, dose: s.dose, received_on: s.received_on, sort: n }).select("id").single();
            if (se) throw se; ids[s.key] = row.id;
          }
          const rows = x.results.filter((r) => ids[r.sample]).map((r) => ({ org_id: orgId, report_id: rep.id, sample_id: ids[r.sample], metric: r.metric, label: r.label, fabric: r.fabric, substrate: r.substrate, stain: r.stain, cycle: r.cycle, value: r.value, std_dev: r.std_dev, unit: r.unit || null }));
          for (let k = 0; k < rows.length; k += 500) { const { error: re } = await supabase.from("plm_lab_results").insert(rows.slice(k, k + 500)); if (re) throw re; }
          log[it.id] = "saved"; setSaveLog((l) => ({ ...l, [it.id]: "saved" }));
        } catch (e) { log[it.id] = "error: " + (e.message || e); setSaveLog((l) => ({ ...l, [it.id]: "error: " + (e.message || e) })); }
      }
      // Files for reports left out aren't kept.
      const drop = done.filter((x) => !x.include).map((x) => x.path); if (drop.length) await supabase.storage.from("lab-reports").remove(drop);
      setSt("done"); onSaved?.();
    } catch (e) { setErr(e.message || String(e)); setSt("map"); }
  };
  const cancel = async () => { const paths = done.map((x) => x.path).filter(Boolean); if (st !== "done" && paths.length) await supabase.storage.from("lab-reports").remove(paths); onClose(); };

  const nDone = done.length, nErr = items.filter((x) => x.status === "error").length;
  const saved = Object.values(saveLog).filter((v) => v === "saved").length; const failed = Object.entries(saveLog).filter(([, v]) => v.startsWith("error"));
  const title = st === "pick" ? "Upload lab reports" : st === "reading" ? `Reading ${items.length} report${items.length === 1 ? "" : "s"}` : st === "done" ? "Saved" : "Check and map";
  const footer = st === "reading" ? <><span className="lab-sub">{busy ? "Keep this open while the reports are read." : `${nDone} read${nErr ? `, ${nErr} couldn't be read` : ""}.`}</span><span style={{ flex: 1 }} /><button className="hw-btn ghost" onClick={cancel}>Cancel</button>{!busy && nErr > 0 && <button className="hw-btn" onClick={retryAll}>Try the {nErr} again</button>}<button className="hw-btn primary" disabled={busy || !nDone} onClick={() => setSt("map")}>Map products →</button></>
    : st === "map" || st === "saving" ? <><button className="hw-btn ghost" disabled={st === "saving"} onClick={() => setSt("reading")}>← Reports</button><span style={{ flex: 1 }} />
      {!ready && included.length > 0 && <span style={{ fontSize: 12.5, color: "var(--coral)" }}>Pick or create a card for each competitor.</span>}
      <button className="hw-btn primary" disabled={!ready || st === "saving"} onClick={save}>{st === "saving" ? `Saving… ${saved} of ${included.length}` : `Save ${included.length} report${included.length === 1 ? "" : "s"} · ${nResults.toLocaleString()} results`}</button></>
    : st === "done" ? <button className="hw-btn primary" onClick={onClose}>Done</button> : null;

  return <Modal title={title} onClose={st === "saving" ? () => {} : cancel} width={1080} footer={footer}>
    {st === "pick" && <label className={"lab-drop" + (drag ? " on" : "")} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); start([...(e.dataTransfer.files || [])]); }}>
      <Icon name="clip" size={20} /><b>Drop lab report PDFs or a zip here</b><span>Stain removal, greying, malodor, colour fastness, dishwasher and surface tests. Each report is read; then you map each product once across all of them before anything is saved.</span>
      <input type="file" accept="application/pdf,.pdf,.zip,application/zip" multiple onChange={(e) => { const f = [...(e.target.files || [])]; if (f.length) start(f); }} />
    </label>}
    {err && <div className="lab-err">{err}</div>}

    {(st === "reading" || st === "done") && <div className="lab-files">{items.map((it) => { const sl = saveLog[it.id];
      return <div key={it.id} className={"lab-file " + it.status}>
        <span className="lab-fs">{it.status === "reading" ? <span className="lab-spin" /> : it.status === "queued" ? <Icon name="clock" size={14} /> : it.status === "error" || sl?.startsWith("error") ? <Icon name="alert" size={14} /> : <Icon name="check" size={14} />}</span>
        <span className="lab-fn"><b>{it.x?.report?.title || it.file.name}</b><small>{it.status === "done" ? `${LAB_TYPES[it.x.report.report_type] || it.x.report.report_type} · ${it.x.samples.length} products · ${it.x.results.length} results${it.dupe ? " · already in Helm" : ""}` : it.status === "error" ? it.err : it.status === "reading" ? "Reading…" : "Waiting"}{st === "done" && sl ? ` · ${sl === "saved" ? "saved" : sl}` : st === "done" && it.status === "done" && !it.include ? " · left out" : ""}</small></span>
        {it.status === "error" && st === "reading" && !busy && <button className="hw-btn sm" onClick={() => retry(it)}>Try again</button>}
      </div>; })}</div>}
    {st === "done" && <div className="lab-wait" style={{ color: "var(--ink)" }}><Icon name="check" size={18} />Saved {saved} report{saved === 1 ? "" : "s"}{failed.length ? `; ${failed.length} failed (see above)` : ""}.</div>}

    {(st === "map" || st === "saving") && <div className="lab-map">
      <section>
        <div className="lab-map-h"><b>Reports</b><span>{included.length} of {done.length} included. Ones already in Helm (same lab project, test and date) start left out.</span></div>
        <div className="lab-rlist">{done.map((it) => <div key={it.id} className={"lab-rrow" + (it.include ? "" : " off")}>
          <input type="checkbox" checked={!!it.include} onChange={(e) => patchItem(it.id, { include: e.target.checked })} aria-label={`Include ${it.x.report.title}`} />
          <span className="lab-rt"><b>{it.x.report.title}</b><small>{fmtD(it.x.report.reported_on)}{it.x.report.lab_project_id ? ` · project ${it.x.report.lab_project_id}` : ""} · {it.x.results.length} results{it.dupe ? ` · already saved ${fmtD(it.dupe.created_at)}` : ""}</small></span>
          <select className="hw-input" value={it.x.report.report_type} onChange={(e) => patchItem(it.id, { x: { ...it.x, report: { ...it.x.report, report_type: e.target.value } } })}>{TYPE_OPTS().map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>)}</div>
      </section>
      <section>
        <div className="lab-map-h"><b>Products</b><span>{products.length} across these reports. Each is mapped once and applied to every report it's in.</span></div>
        {products.map((g) => { const m = map[g.key] || {}; const pool = cards.filter((c) => !!c.is_ours === !!m.is_ours);
          const conf = m.is_ours ? (g.ai_prog && m.program_id === g.ai_prog ? g.confidence : null) : (g.ai_card && m.product_id === g.ai_card ? g.confidence : null);
          const badge = m.is_ours ? (!m.program_id ? ["No program", "slate"] : conf == null ? ["Your choice", "slate"] : conf >= 0.8 ? ["Matched", "green"] : ["Check", "amber"]) : m.product_id === "new" ? ["New card", "blue"] : conf == null ? ["Your choice", "slate"] : conf >= 0.8 ? ["Matched", "green"] : ["Check", "amber"];
          return <div key={g.key} className={"lab-prow" + (m.is_ours ? " ours" : "")}>
            <div className="lab-pn"><b>{g.names[0]}</b>{g.names.length > 1 && <small>also as: {g.names.slice(1, 3).join("; ")}{g.names.length > 3 ? "…" : ""}</small>}
              <small>{g.codes.join(", ") || "no lab code"} · in {g.n} report{g.n === 1 ? "" : "s"}{g.reason ? ` · ${g.reason}` : ""}</small></div>
            <div className="lab-pc">
              <div className="lab-pc-top"><Seg value={m.is_ours ? "ours" : "comp"} options={[["ours", "Ours"], ["comp", "Competitor"]]} onChange={(v) => setM(g.key, v === "ours" ? { is_ours: true, product_id: "", new_brand: m.new_brand || "Earth Breeze" } : { is_ours: false, program_id: "", product_id: g.ai_card || "new" })} /><Chip t={badge[1]}>{badge[0]}</Chip></div>
              <div className="lab-pf">
                {m.is_ours && <>
                  <label>Program<select className="hw-input" value={m.program_id || ""} onChange={(e) => { setM(g.key, { program_id: e.target.value }); loadForms(e.target.value); }}><option value="">— Not linked —</option>{programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                  <label>Version<input className="hw-input" value={m.version_label || ""} list={"lab-v-" + g.key} placeholder="e.g. L-06" onChange={(e) => setM(g.key, { version_label: e.target.value })} /><datalist id={"lab-v-" + g.key}>{(forms[m.program_id] || []).map((f) => <option key={f.id} value={f.version || f.name} />)}</datalist></label>
                </>}
                <label>{m.is_ours ? "Product card (optional)" : "Card"}<select className="hw-input" value={m.product_id || ""} onChange={(e) => setM(g.key, { product_id: e.target.value })}>
                  {m.is_ours && <option value="">— None —</option>}<option value="new">+ New card…</option>
                  {pool.map((c) => <option key={c.id} value={c.id}>{c.brand ? c.brand + " " : ""}{c.name}</option>)}</select></label>
                {m.product_id === "new" && <>
                  <label>Brand<input className="hw-input" value={m.new_brand || ""} onChange={(e) => setM(g.key, { new_brand: e.target.value })} /></label>
                  <label>Name<input className="hw-input" value={m.new_name || ""} onChange={(e) => setM(g.key, { new_name: e.target.value })} /></label>
                  <label>Category<select className="hw-input" value={m.new_cat || "other"} onChange={(e) => setM(g.key, { new_cat: e.target.value })}>{CATS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                </>}
              </div>
            </div>
          </div>; })}
        {controls.length > 0 && <div className="lab-sub" style={{ marginTop: 8 }}>Controls kept with their reports but not mapped: {controls.map((g) => `${g.names[0]} (${g.n})`).join(", ")}.</div>}
      </section>
    </div>}
  </Modal>;
}

// ───────────────────────── views ─────────────────────────
// Program → Lab results tab.
export function LabProgramTab({ program }) {
  const { orgId } = useAuth();
  const [data, reload] = useLabData({ orgId, programId: program.id });
  const [up, setUp] = useState(false); const [open, setOpen] = useState(null);
  const latest = useMemo(() => { if (!data) return []; const seen = new Set(); return data.reports.filter((r) => (seen.has(r.report_type) ? false : seen.add(r.report_type))); }, [data]);
  return <div className="lab">
    <style>{LAB_CSS}</style>
    <div className="lab-top"><div><b>Lab results</b><span>Third-party test reports for {program.name}, by version, against competitors tested alongside.</span></div>
      <button className="hw-btn primary" onClick={() => setUp(true)}><Icon name="plus" size={14} />Upload report</button></div>
    {!data ? <div className="lab-empty">Loading…</div> : !data.reports.length ? <div className="lab-empty">No lab reports for this program yet. Upload a PDF; Helm reads the results, matches each product, and you confirm before it's saved.</div> : <>
      <div className="lab-card"><VersionTracker data={data} programId={program.id} /></div>
      {latest.map((r) => <div key={r.id} className="lab-card">
        <div className="lab-card-h"><b>Latest {(LAB_TYPES[r.report_type] || "test").toLowerCase()}</b><span>{r.lab} · {fmtD(r.reported_on)}</span><span style={{ flex: 1 }} /><button className="hw-btn ghost sm" onClick={() => setOpen(r)}>Details and PDF</button></div>
        {r.summary && <p className="lab-summary">{r.summary}</p>}
        <ReportCharts report={r} samples={data.samples} results={data.results} products={data.products} programs={data.programs} />
      </div>)}
      <div className="lab-card"><div className="lab-card-h"><b>All reports</b></div><ReportList data={data} onOpen={setOpen} /></div>
    </>}
    {up && <LabUpload programId={program.id} onClose={() => setUp(false)} onSaved={reload} />}
    {open && data && <ReportModal report={open} data={data} onClose={() => setOpen(null)} onDeleted={reload} />}
  </div>;
}

// Product card (Reviews) → Lab tab: every test this product was in.
export function LabProductPanel({ product }) {
  const { orgId } = useAuth();
  const [data, reload] = useLabData({ orgId, productId: product.id });
  const [open, setOpen] = useState(null);
  if (!data) return <div className="lab-empty">Loading…</div>;
  return <div className="lab" style={{ padding: 0 }}><style>{LAB_CSS}</style>
    {!data.reports.length ? <div className="lab-empty">No lab results for this product yet. Upload reports from PLM → Lab or a program's Lab results tab.</div> : <>
      {data.reports.map((r) => <div key={r.id} className="lab-card">
        <div className="lab-card-h"><b>{LAB_TYPES[r.report_type]}</b><span>{r.lab} · {fmtD(r.reported_on)}</span><span style={{ flex: 1 }} /><button className="hw-btn ghost sm" onClick={() => setOpen(r)}>Details and PDF</button></div>
        <ReportCharts report={r} samples={data.samples} results={data.results} products={data.products} programs={data.programs} />
      </div>)}
    </>}
    {open && <ReportModal report={open} data={data} onClose={() => setOpen(null)} onDeleted={reload} />}
  </div>;
}

// PLM → Lab: every report, and every product that's been tested.
export default function LabHome({ onOpenProgram }) {
  const { orgId } = useAuth();
  const [data, reload] = useLabData({ orgId, all: true });
  const [up, setUp] = useState(false); const [open, setOpen] = useState(null); const [type, setType] = useState("all");
  const shown = data ? { ...data, reports: data.reports.filter((r) => type === "all" || r.report_type === type) } : null;
  const tested = useMemo(() => {
    if (!data) return [];
    const m = new Map();
    for (const s of data.samples) {
      if (s.is_control) continue;
      const key = s.is_ours ? `p:${s.program_id || s.name}:${s.version_label || ""}` : `c:${s.product_id || s.name}`;
      if (!m.has(key)) m.set(key, { key, s, n: 0, label: sampleLabel(s, data.products, data.programs) });
      m.get(key).n++;
    }
    return [...m.values()].sort((a, b) => (b.s.is_ours ? 1 : 0) - (a.s.is_ours ? 1 : 0) || b.n - a.n);
  }, [data]);
  return <div className="lab">
    <style>{LAB_CSS}</style>
    <div className="lab-top"><div><b>Lab results</b><span>Third-party test reports, read into results by product, stain, fabric and wash cycle.</span></div>
      <button className="hw-btn primary" onClick={() => setUp(true)}><Icon name="plus" size={14} />Upload reports</button></div>
    {!data ? <div className="lab-empty">Loading…</div> : <>
      {tested.length > 0 && <div className="lab-card"><div className="lab-card-h"><b>Products tested</b><span>{tested.filter((t) => t.s.is_ours).length} of ours · {tested.filter((t) => !t.s.is_ours).length} competitors</span></div>
        <div className="lab-tested">{tested.map((t) => {
          const prog = t.s.is_ours && data.programs.find((p) => p.id === t.s.program_id);
          return <div key={t.key} className="lab-tp"><Chip t={t.s.is_ours ? "teal" : "slate"}>{t.s.is_ours ? "Ours" : "Competitor"}</Chip><b>{t.label}</b><small>{t.n} test{t.n === 1 ? "" : "s"}</small>
            {prog && onOpenProgram && <button className="hw-btn ghost sm" onClick={() => onOpenProgram(prog)}>Open program</button>}</div>;
        })}</div></div>}
      <div className="lab-card"><div className="lab-card-h"><b>Reports</b><span style={{ flex: 1 }} /><Seg value={type} options={[["all", "All"], ...Object.entries(LAB_TYPES).filter(([k]) => data.reports.some((r) => r.report_type === k))]} onChange={setType} /></div>
        <ReportList data={shown} onOpen={setOpen} /></div>
    </>}
    {up && <LabUpload onClose={() => setUp(false)} onSaved={reload} />}
    {open && data && <ReportModal report={open} data={data} onClose={() => setOpen(null)} onDeleted={reload} />}
  </div>;
}

export const LAB_CSS = `
.lab{flex:1;overflow:auto;padding:16px 24px 40px;display:flex;flex-direction:column;gap:14px;container:lab / inline-size}
.lab-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.lab-top>div{flex:1;min-width:220px;display:flex;flex-direction:column;gap:2px}.lab-top b{font-size:16px}.lab-top span{font-size:13px;color:var(--ink3)}
.lab-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px 16px;min-width:0}
.lab-card-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px}.lab-card-h b{font-size:14.5px}.lab-card-h>span{font-size:12.5px;color:var(--ink3)}
.lab-empty{padding:28px;text-align:center;color:var(--ink3);font-size:13.5px;background:var(--surface);border:1px dashed var(--line);border-radius:14px}
.lab-summary{margin:6px 0 10px;font-size:13.5px;line-height:1.55;color:var(--ink2);max-width:80ch}
.lab-meta{display:flex;gap:8px 14px;flex-wrap:wrap;align-items:center;font-size:12.5px;color:var(--ink2);margin-bottom:6px}
.lab-cond{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.lab-cond>span{display:flex;flex-direction:column;background:var(--surface2,#f6f7f9);border-radius:8px;padding:5px 9px;font-size:12px;max-width:100%}.lab-cond small{font-size:10.5px;color:var(--ink3);text-transform:uppercase;letter-spacing:.04em}
.lab-samples{display:flex;flex-direction:column;gap:6px;margin:10px 0}.lab-samples>div{display:flex;gap:6px 8px;align-items:center;flex-wrap:wrap;font-size:13px}.lab-samples small{color:var(--ink3);font-size:12px;flex-basis:100%}
.lab-charts{display:flex;flex-direction:column;gap:14px}
.lab-block{min-width:0}
.lab-bh{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:4px 0 10px}.lab-bh b{font-size:14px}.lab-bh .sp{flex:1}
.lab-sub{font-size:12px;color:var(--ink3);line-height:1.45}
.lab-note{font-size:13px;color:var(--ink2);margin:6px 0 8px;line-height:1.5}
.lab-legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--ink2);margin:6px 0 8px}.lab-legend span{display:inline-flex;align-items:center;gap:6px}.lab-legend i{width:10px;height:10px;border-radius:3px;display:inline-block}.lab-legend em{font-style:normal;font-size:10.5px;color:var(--ink3);border:1px solid var(--line);border-radius:4px;padding:0 4px}
.lab-kpis{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;margin-bottom:6px}
.lab-kpi{border:1px solid var(--line);border-left-width:4px;border-radius:10px;padding:8px 11px;display:flex;flex-direction:column;gap:1px;min-width:0}.lab-kpi.plain{border-left-width:1px}
.lab-kpi span{font-size:12px;color:var(--ink2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lab-kpi b{font-size:22px;font-variant-numeric:tabular-nums}.lab-kpi small{font-size:11.5px;color:var(--ink3)}
.lab-rows{display:flex;flex-direction:column}
.lab-row{display:grid;grid-template-columns:minmax(120px,230px) minmax(0,1fr) 84px;gap:10px;align-items:center;padding:5px 0;border-top:1px solid var(--line)}
.lab-row.head{font-size:11px;color:var(--ink3);text-transform:uppercase;letter-spacing:.04em;border-top:none;padding-bottom:2px}
.lab-stain{font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lab-bars{display:flex;flex-direction:column;gap:2px;min-width:0}
.lab-bar{display:flex;align-items:center;gap:6px;height:11px}.lab-bar i{display:block;height:9px;border-radius:0 4px 4px 0;min-width:2px}.lab-bar em{font-style:normal;font-size:10.5px;color:var(--ink2);font-variant-numeric:tabular-nums;white-space:nowrap}
.lab-gap{text-align:right;font-size:12.5px;font-weight:650;font-variant-numeric:tabular-nums}
.lab-multi{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}
.lab-mini{border:1px solid var(--line);border-radius:10px;padding:8px 10px;min-width:0}.lab-mini svg{width:100%;height:auto;display:block}
.lab-mini-h{font-size:12.5px;font-weight:650;margin-bottom:2px}.lab-mini-h small{font-weight:400;color:var(--ink3)}
.lab-mini-f{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;font-variant-numeric:tabular-nums;margin-top:2px}.lab-mini-f span{display:inline-flex;align-items:center;gap:5px;font-weight:650}.lab-mini-f i{width:8px;height:8px;border-radius:2px}.lab-mini-f small{font-weight:400;color:var(--ink3)}
.lab-tw{overflow-x:auto}
.lab-t{width:100%;border-collapse:collapse;font-size:12.5px}.lab-t th{text-align:left;font-size:11px;color:var(--ink3);font-weight:600;padding:6px 8px;border-bottom:1px solid var(--line);white-space:nowrap}.lab-t td{padding:6px 8px;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums;white-space:nowrap}.lab-t small{font-size:11px}
.lab-trend svg{width:100%;height:auto;max-height:200px;display:block}
.lab-list{display:flex;flex-direction:column}
.lab-li{display:grid;grid-template-columns:100px minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr);gap:10px;align-items:center;padding:9px 6px;border:none;border-top:1px solid var(--line);background:none;font:inherit;text-align:left;cursor:pointer;color:var(--ink);border-radius:6px}
.lab-li:hover{background:var(--surface2,#f6f7f9)}
.lab-li-d{font-size:12px;color:var(--ink3)}.lab-li-m{display:flex;flex-direction:column;min-width:0}.lab-li-m b{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lab-li-m small{font-size:11.5px;color:var(--ink3)}
.lab-li-p{display:flex;flex-wrap:wrap;gap:4px;min-width:0}.lab-li-k{font-size:12px;color:var(--ink2)}
.lab-tested{display:flex;flex-direction:column}.lab-tp{display:flex;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line);font-size:13px;flex-wrap:wrap}.lab-tp small{color:var(--ink3)}
.lab-drop{display:flex;flex-direction:column;align-items:center;gap:6px;padding:34px 20px;border:1.5px dashed var(--line);border-radius:14px;text-align:center;cursor:pointer;color:var(--ink2);font-size:13px}.lab-drop b{font-size:14.5px;color:var(--ink)}.lab-drop span{max-width:56ch;line-height:1.5}.lab-drop input{margin-top:8px}
.lab-wait{display:flex;align-items:center;gap:10px;padding:22px 6px;font-size:13.5px;color:var(--ink2)}
.lab-spin{width:16px;height:16px;border-radius:50%;border:2px solid var(--line);border-top-color:var(--accent,#2563eb);animation:labspin .8s linear infinite}@keyframes labspin{to{transform:rotate(360deg)}}
.lab-err{background:#fbebeb;color:#9b1c1c;border-radius:10px;padding:9px 12px;font-size:13px;margin:8px 0}
.lab-warn{background:#fff4df;color:#7a4b00;border-radius:10px;padding:9px 12px;font-size:13px;margin-bottom:10px}
.lab-rf{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.lab-rf label,.lab-sm-f label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:var(--ink3);min-width:0}.lab-rf .wide{grid-column:1 / -1}
.lab-sm{border:1px solid var(--line);border-radius:12px;padding:10px 12px;margin-bottom:8px}
.lab-sm-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.lab-sm-h b{font-size:13.5px}
.lab-sm-sub{font-size:11.5px;color:var(--ink3);margin:3px 0 8px}
.lab-sm-f{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.lab-drop.on{border-color:var(--accent,#2563eb);background:var(--accent-soft,#eef4ff)}
.lab-files{display:flex;flex-direction:column;max-height:46vh;overflow:auto;border:1px solid var(--line);border-radius:12px}
.lab-file{display:flex;align-items:center;gap:10px;padding:8px 12px;border-top:1px solid var(--line);font-size:13px}.lab-file:first-child{border-top:none}
.lab-fs{width:18px;display:flex;justify-content:center;color:var(--ink3)}.lab-file.done .lab-fs{color:var(--green)}.lab-file.error .lab-fs{color:var(--coral)}
.lab-fn{flex:1;min-width:0;display:flex;flex-direction:column}.lab-fn b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lab-fn small{font-size:11.5px;color:var(--ink3)}.lab-file.error .lab-fn small{color:var(--coral)}
.lab-map{display:flex;flex-direction:column;gap:18px}
.lab-map-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:8px}.lab-map-h b{font-size:14px}.lab-map-h span{font-size:12.5px;color:var(--ink3)}
.lab-rlist{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:12px;max-height:240px;overflow:auto}
.lab-rrow{display:grid;grid-template-columns:20px minmax(0,1fr) 190px;gap:10px;align-items:center;padding:6px 10px;border-top:1px solid var(--line)}.lab-rrow:first-child{border-top:none}.lab-rrow.off{opacity:.55}
.lab-rt{display:flex;flex-direction:column;min-width:0}.lab-rt b{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.lab-rt small{font-size:11.5px;color:var(--ink3)}
.lab-prow{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.6fr);gap:14px;padding:10px 12px;border:1px solid var(--line);border-left:3px solid var(--line2,#d4d4d8);border-radius:12px;margin-bottom:8px}
.lab-prow.ours{border-left-color:var(--accent,#2563eb)}
.lab-pn{display:flex;flex-direction:column;gap:2px;min-width:0}.lab-pn b{font-size:13.5px}.lab-pn small{font-size:11.5px;color:var(--ink3)}
.lab-pc{display:flex;flex-direction:column;gap:8px;min-width:0}.lab-pc-top{display:flex;gap:8px;align-items:center}
.lab-pf{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px}.lab-pf label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:var(--ink3);min-width:0}
@container lab (max-width: 720px){
  .lab-prow{grid-template-columns:minmax(0,1fr)}.lab-rrow{grid-template-columns:20px minmax(0,1fr)}.lab-rrow select{grid-column:2}
  .lab{padding:12px 14px 30px}
  .lab-row{grid-template-columns:minmax(0,1fr) 64px}.lab-row .lab-stain{grid-column:1 / -1}.lab-row.head span:nth-child(2){display:none}
  .lab-li{grid-template-columns:minmax(0,1fr)}.lab-li-d{order:2}
  .lab-rf{grid-template-columns:1fr 1fr}
}
`;
