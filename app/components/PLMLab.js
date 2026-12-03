"use client";
// PLM → Lab results: third-party lab reports (stain removal, greying, yellowing...)
// uploaded as PDFs, read by AI into results per product, stain, fabric and wash
// cycle, matched to our programs (with a version) and to competitor product cards,
// and charted: SRI by stain, whiteness by fabric and cycle, and our versions over
// time against competitors.
import { useState, useEffect, useMemo, useCallback } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callLab } from "../lib/rdAdvisor";
import { Icon, Chip, Modal, Seg } from "./work/ui";

const CATS = [["laundry_sheets", "Laundry sheets"], ["dish_tabs", "Dish tabs"], ["stain_remover", "Stain remover"], ["toilet", "Toilet tablets"], ["multi_surface", "Multi-surface"], ["scent_booster", "Scent booster"], ["other", "Other"]];
export const LAB_TYPES = { stain_removal: "Stain removal", greying: "Greying / whiteness", yellowing: "Yellowing", other: "Other test" };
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
        supabase.from("plm_lab_results").select("id,report_id,sample_id,metric,label,fabric,substrate,stain,cycle,value,std_dev").in("report_id", ids).limit(20000),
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
  const card = products?.find((p) => p.id === s.product_id);
  if (s.is_ours) { const prog = programs?.find((p) => p.id === s.program_id); return s.version_label ? `${prog ? prog.name + " " : ""}${s.version_label}`.trim() : prog?.name || card?.name || s.name; }
  return card ? `${card.brand ? card.brand + " " : ""}${card.name}` : s.name;
}
// Short name for tight spots: our version, or the competitor's brand.
function shortLabel(s, products) {
  if (s.is_ours) return s.version_label || "Ours";
  const card = products?.find((p) => p.id === s.product_id); return card?.brand || (card?.name || s.name).split(/\s+/).slice(0, 2).join(" ");
}
function colorFor(samples) {
  let o = 0, t = 0; const m = {};
  for (const s of samples) m[s.id] = s.is_ours ? OURS_COL[o++ % OURS_COL.length] : THEIR_COL[t++ % THEIR_COL.length];
  return m;
}
const ordered = (samples) => [...samples].sort((a, b) => (b.is_ours ? 1 : 0) - (a.is_ours ? 1 : 0) || (a.sort || 0) - (b.sort || 0));

// Headline numbers for one sample in one report.
function keyStats(results, sampleId) {
  const r = results.filter((x) => x.sample_id === sampleId); const out = {};
  const sri = r.filter((x) => x.metric === "sri"); if (sri.length) { out.avg_sri = mean(sri.map((x) => +x.value)); out.n_stains = sri.length; out.total_sri = sri.reduce((a, x) => a + +x.value, 0); }
  const rd = r.find((x) => x.metric === "redeposition_delta_e"); if (rd) out.redep = +rd.value;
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

// SRI (or Delta E left) per stain: one bar per product, sorted to show where we lead or trail.
function StainChart({ samples, results, labels, cols, short }) {
  const [metric, setMetric] = useState("sri"); const [sort, setSort] = useState("gap");
  const S = ordered(samples); const ours = S.filter((s) => s.is_ours); const others = S.filter((s) => !s.is_ours);
  const hiBetter = metric === "sri";
  const rows = useMemo(() => {
    const m = new Map();
    for (const x of results.filter((r) => r.metric === metric && r.stain)) {
      const k = normStain(x.stain); if (!m.has(k)) m.set(k, { stain: x.stain, i: m.size, v: {} });
      m.get(k).v[x.sample_id] = { v: +x.value, sd: x.std_dev != null ? +x.std_dev : null };
    }
    const arr = [...m.values()].map((row) => {
      const o = ours.length ? row.v[ours[0].id]?.v : null; const t = others.map((s) => row.v[s.id]?.v).filter((v) => v != null);
      const best = t.length ? (hiBetter ? Math.max(...t) : Math.min(...t)) : null;
      return { ...row, gap: o != null && best != null ? (hiBetter ? o - best : best - o) : null };
    });
    if (sort === "gap") arr.sort((a, b) => (b.gap ?? -1e9) - (a.gap ?? -1e9)); else if (sort === "low") arr.sort((a, b) => (a.gap ?? 1e9) - (b.gap ?? 1e9)); else arr.sort((a, b) => a.i - b.i);
    return arr;
  }, [results, metric, sort, samples]);
  if (!rows.length) return null;
  const max = Math.max(...rows.flatMap((r) => Object.values(r.v).map((x) => x.v)), hiBetter ? 10 : 1) * 1.05;
  const summary = S.map((s) => { const vals = rows.map((r) => r.v[s.id]?.v).filter((v) => v != null); return { s, avg: mean(vals), total: vals.reduce((a, v) => a + v, 0), n: vals.length, wins: rows.filter((r) => { const all = Object.entries(r.v); if (all.length < 2) return false; const b = hiBetter ? Math.max(...all.map(([, x]) => x.v)) : Math.min(...all.map(([, x]) => x.v)); return r.v[s.id]?.v === b; }).length }; });
  const redep = S.map((s) => ({ s, v: results.find((r) => r.sample_id === s.id && r.metric === "redeposition_delta_e")?.value })).filter((x) => x.v != null);
  const wins = rows.filter((r) => r.gap > 0).length; const losses = rows.filter((r) => r.gap < 0).length;
  return <div className="lab-block">
    <div className="lab-bh"><b>{hiBetter ? "Stain removal index by stain" : "Colour difference left after washing (Delta E)"}</b><span className="sp" />
      <Seg value={metric} options={[["sri", "SRI"], ["stain_delta_e", "Delta E"]]} onChange={setMetric} />
      <Seg value={sort} options={[["gap", "Our lead first"], ["low", "Our gap first"], ["report", "Report order"]]} onChange={setSort} /></div>
    <div className="lab-kpis">{summary.map(({ s, avg, total, n, wins: w }) => <div key={s.id} className="lab-kpi" style={{ borderColor: cols[s.id] }}>
      <span>{labels[s.id]}</span><b>{f1(avg)}</b><small>{hiBetter ? "average SRI" : "average Delta E"} · total {f1(total)} · best on {w} of {n}</small></div>)}
      {redep.length > 0 && <div className="lab-kpi plain"><span>Soil redeposition (Delta E, lower is better)</span><b style={{ fontSize: 15 }}>{redep.map((x) => `${short[x.s.id]} ${f1(x.v, 2)}`).join(" · ")}</b><small>{redep.length > 1 ? (Math.max(...redep.map((x) => x.v)) - Math.min(...redep.map((x) => x.v)) < 1 ? "Under 1.0: not visible to the eye" : "") : ""}</small></div>}
    </div>
    {ours.length > 0 && others.length > 0 && <div className="lab-note">{labels[ours[0].id]} {hiBetter ? "removes more" : "leaves less"} on <b>{wins}</b> of {rows.length} stains and trails on <b>{losses}</b>{rows[0]?.gap > 0 ? `; biggest lead: ${rows[0].stain} (${signed(rows[0].gap)})` : ""}.</div>}
    <Legend items={S.map((s) => ({ id: s.id, col: cols[s.id], label: labels[s.id], ours: s.is_ours }))} />
    <div className="lab-rows">
      <div className="lab-row head"><span>Stain</span><span>{hiBetter ? "SRI (0–100, higher is better)" : "Delta E (lower is better)"}</span>{ours.length > 0 && others.length > 0 && <span className="lab-gap">Ours vs best other</span>}</div>
      {rows.map((r) => <div key={r.stain} className="lab-row">
        <span className="lab-stain" title={r.stain}>{r.stain}</span>
        <span className="lab-bars">{S.map((s) => { const x = r.v[s.id]; return <span key={s.id} className="lab-bar" title={`${labels[s.id]}: ${x ? f1(x.v, 2) : "—"}${x?.sd != null ? ` ± ${f1(x.sd, 2)}` : ""}`}>
          <i style={{ width: x ? `${Math.max(0.5, (x.v / max) * 100)}%` : 0, background: cols[s.id] }} /><em>{x ? f1(x.v) : "—"}</em></span>; })}</span>
        {ours.length > 0 && others.length > 0 && <span className="lab-gap" style={{ color: r.gap > 0.5 ? "var(--green)" : r.gap < -0.5 ? "var(--coral)" : "var(--ink3)" }}>{signed(r.gap)}</span>}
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

function OtherTable({ samples, results, labels }) {
  const rows = results.filter((r) => r.metric === "other"); if (!rows.length) return null;
  const keys = [...new Set(rows.map((r) => [r.label, r.substrate, r.stain, r.cycle].filter((x) => x != null && x !== "").join(" · ")))];
  const S = ordered(samples);
  return <div className="lab-block"><div className="lab-bh"><b>Other results</b></div>
    <div className="lab-tw"><table className="lab-t"><thead><tr><th>Measure</th>{S.map((s) => <th key={s.id}>{labels[s.id]}</th>)}</tr></thead>
      <tbody>{keys.map((k) => <tr key={k}><td>{k}</td>{S.map((s) => { const r = rows.find((x) => x.sample_id === s.id && [x.label, x.substrate, x.stain, x.cycle].filter((y) => y != null && y !== "").join(" · ") === k); return <td key={s.id}>{r ? f1(r.value, 2) : "—"}</td>; })}</tr>)}</tbody></table></div></div>;
}

export function ReportCharts({ report, samples, results, products, programs }) {
  const S = samples.filter((s) => s.report_id === report.id); const R = results.filter((r) => r.report_id === report.id);
  const labels = Object.fromEntries(S.map((s) => [s.id, sampleLabel(s, products, programs)])); const cols = colorFor(ordered(S));
  const short = Object.fromEntries(S.map((s) => [s.id, shortLabel(s, products)]));
  const has = (m) => R.some((r) => r.metric === m);
  return <div className="lab-charts">
    {(has("sri") || has("stain_delta_e")) && <StainChart samples={S} results={R} labels={labels} cols={cols} short={short} />}
    {(has("wi") || has("wi_delta")) && <CycleChart samples={S} results={R} labels={labels} cols={cols} metric="wi" />}
    {(has("yi") || has("yi_delta")) && <CycleChart samples={S} results={R} labels={labels} cols={cols} metric="yi" />}
    {!has("sri") && !has("stain_delta_e") && has("redeposition_delta_e") && <div className="lab-note">Soil redeposition (Delta E): {S.map((s) => `${short[s.id]} ${f1(R.find((r) => r.sample_id === s.id && r.metric === "redeposition_delta_e")?.value, 2)}`).join(" · ")}</div>}
    <OtherTable samples={S} results={R} labels={labels} />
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
    <div className="lab-samples">{ordered(S).map((s) => <div key={s.id}><b>{sampleLabel(s, data.products, data.programs)}</b>{s.is_ours && <Chip t="teal">Ours</Chip>}
      <small>As tested: {s.name}{s.lab_code ? ` · ${s.lab_code}` : ""}{s.lot ? ` · lot ${s.lot}` : ""}{s.dose ? ` · ${s.dose}` : ""}</small></div>)}</div>
    <ReportCharts report={report} samples={data.samples} results={data.results} products={data.products} programs={data.programs} />
  </Modal>;
}

// ───────────────────────── reports list ─────────────────────────
function ReportList({ data, onOpen }) {
  if (!data.reports.length) return <div className="lab-empty">No lab reports yet. Upload a PDF and the results are read into Helm.</div>;
  return <div className="lab-list">{data.reports.map((r) => {
    const S = ordered(data.samples.filter((s) => s.report_id === r.id));
    const ours = S.find((s) => s.is_ours); const st = ours ? keyStats(data.results.filter((x) => x.report_id === r.id), ours.id) : {};
    const comp = S.filter((s) => !s.is_ours).map((s) => keyStats(data.results.filter((x) => x.report_id === r.id), s.id));
    const line = st.avg_sri != null ? `Avg SRI ${f1(st.avg_sri)}${comp.some((c) => c.avg_sri != null) ? ` vs ${comp.filter((c) => c.avg_sri != null).map((c) => f1(c.avg_sri)).join(" / ")}` : ""}`
      : st.wi_delta ? `Whiteness change ${Object.entries(st.wi_delta).map(([f, x]) => `${FABRIC[f]} ${signed(x.v)}`).join(", ")}` : "";
    return <button key={r.id} className="lab-li" onClick={() => onOpen(r)}>
      <span className="lab-li-d">{fmtD(r.reported_on || r.created_at)}</span>
      <span className="lab-li-m"><b>{r.title}</b><small>{[LAB_TYPES[r.report_type], r.lab].filter(Boolean).join(" · ")}</small></span>
      <span className="lab-li-p">{S.map((s) => <Chip key={s.id} t={s.is_ours ? "teal" : "slate"}>{sampleLabel(s, data.products, data.programs)}</Chip>)}</span>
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
    const comp = S.filter((s) => !s.is_ours).map((s) => ({ s, k: keyStats(R, s.id) }));
    for (const o of S.filter((s) => s.is_ours && (!programId || s.program_id === programId))) rows.push({ r, s: o, k: keyStats(R, o.id), comp });
  }
  if (!rows.length) return null;
  const fabrics = FABRIC_ORDER.filter((f) => rows.some((x) => x.k.wi_delta?.[f]));
  const bestComp = (row, fn, hi) => { const v = row.comp.map((c) => fn(c.k)).filter((x) => x != null); return v.length ? (hi ? Math.max(...v) : Math.min(...v)) : null; };
  const cell = (v, c, hi, d = 1) => <td><b>{f1(v, d)}</b>{c != null && v != null && <small style={{ color: (hi ? v - c : c - v) > 0.05 ? "var(--green)" : (hi ? v - c : c - v) < -0.05 ? "var(--coral)" : "var(--ink3)" }}> vs {f1(c, d)}</small>}</td>;
  const sriPts = rows.filter((x) => x.k.avg_sri != null);
  return <div className="lab-block">
    <div className="lab-bh"><b>Our versions over time</b><span className="sp" /><span className="lab-sub">Each row is one test. "vs" is the best competitor in the same test, the fair comparison when lab conditions differ between tests.</span></div>
    {sriPts.length >= 2 && <SriTrend pts={sriPts} bestComp={(row) => bestComp(row, (k) => k.avg_sri, true)} />}
    <div className="lab-tw"><table className="lab-t">
      <thead><tr><th>Reported</th><th>Version</th><th>Test</th><th>Avg SRI</th><th>Redeposition ΔE</th>{fabrics.map((f) => <th key={f}>WI change, {FABRIC[f].toLowerCase()}</th>)}</tr></thead>
      <tbody>{rows.slice().reverse().map((x) => <tr key={x.s.id}>
        <td>{fmtD(x.r.reported_on)}</td><td><b>{x.s.version_label || "—"}</b></td><td>{LAB_TYPES[x.r.report_type]}</td>
        {x.k.avg_sri != null ? cell(x.k.avg_sri, bestComp(x, (k) => k.avg_sri, true), true) : <td>—</td>}
        {x.k.redep != null ? cell(x.k.redep, bestComp(x, (k) => k.redep, false), false, 2) : <td>—</td>}
        {fabrics.map((f) => x.k.wi_delta?.[f] ? <td key={f}><b>{signed(x.k.wi_delta[f].v)}</b>{(() => { const c = bestComp(x, (k) => k.wi_delta?.[f]?.v, true); return c != null ? <small style={{ color: x.k.wi_delta[f].v - c > 0.05 ? "var(--green)" : x.k.wi_delta[f].v - c < -0.05 ? "var(--coral)" : "var(--ink3)" }}> vs {signed(c)}</small> : null; })()}</td> : <td key={f}>—</td>)}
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
const toB64 = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(file); });

export function LabUpload({ programId, onClose, onSaved }) {
  const { orgId, user } = useAuth();
  const [files, setFiles] = useState([]); const [i, setI] = useState(0); const [st, setSt] = useState("pick"); const [err, setErr] = useState(null);
  const [x, setX] = useState(null); const [programs, setPrograms] = useState([]); const [cards, setCards] = useState([]); const [forms, setForms] = useState({}); const [dupe, setDupe] = useState(null); const [saved, setSaved] = useState([]);
  useEffect(() => { if (!orgId) return;
    supabase.from("plm_programs").select("id,name,category").eq("org_id", orgId).is("deleted_at", null).order("name").then(({ data }) => setPrograms(data || []));
    supabase.from("plm_review_products").select("id,name,brand,category,is_ours,program_id").eq("org_id", orgId).order("name").then(({ data }) => setCards(data || [])); }, [orgId]);
  const loadForms = async (pid) => { if (!pid || forms[pid]) return; const { data } = await supabase.from("plm_formulations").select("id,name,version").eq("program_id", pid); setForms((f) => ({ ...f, [pid]: data || [] })); };

  const read = async (file) => {
    setErr(null); setSt("reading"); setX(null); setDupe(null);
    try {
      if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) throw new Error("Upload the report as a PDF.");
      const path = `${orgId}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_")}`;
      const [up, b64] = await Promise.all([supabase.storage.from("lab-reports").upload(path, file, { contentType: "application/pdf" }), toB64(file)]);
      if (up.error) throw new Error(`Couldn't store the PDF: ${up.error.message}`);
      const r = await callLab({ action: "extract", pdf_base64: b64, file_name: file.name, program_id: programId || null });
      if (!r.success) { await supabase.storage.from("lab-reports").remove([path]); throw new Error(r.error || "The report couldn't be read."); }
      const oursKeys = r.samples.filter((s) => s.is_ours).map((s) => s.key);
      const samples = r.samples.map((s) => {
        const prog = s.is_ours ? (s.program_id || (programId && oursKeys.length === 1 ? programId : null)) : null;
        const card = s.product_id || (s.is_ours ? "" : "new");
        if (prog) loadForms(prog);
        return { ...s, program_id: prog || "", product_id: card, new_name: s.product_name || s.name, new_brand: s.brand || "", new_cat: s.category || "other", ai_prog: s.program_id, ai_card: s.product_id };
      });
      setX({ ...r, samples, file_path: path, file_name: file.name });
      if (r.report?.lab_project_id) {
        const { data } = await supabase.from("plm_lab_reports").select("id,title,created_at").eq("org_id", orgId).eq("lab_project_id", r.report.lab_project_id).eq("report_type", r.report.report_type).limit(1);
        if (data?.length) setDupe(data[0]);
      }
      setSt("review");
    } catch (e) { setErr(e.message || String(e)); setSt("pick"); }
  };
  useEffect(() => { if (files.length && i < files.length && st === "pick" && !err) read(files[i]); }, [files, i]);
  const upd = (k, patch) => setX((v) => ({ ...v, samples: v.samples.map((s) => (s.key === k ? { ...s, ...patch } : s)) }));
  const ok = x && x.samples.every((s) => s.is_ours || s.product_id);

  const save = async () => {
    setSt("saving"); setErr(null);
    try {
      const rp = x.report;
      const { data: rep, error } = await supabase.from("plm_lab_reports").insert({ org_id: orgId, title: rp.title, lab: rp.lab, lab_project_id: rp.lab_project_id, report_type: rp.report_type, standard: rp.standard,
        conditions: rp.conditions || {}, tested_on: rp.tested_on, reported_on: rp.reported_on, summary: rp.summary, file_path: x.file_path, file_name: x.file_name,
        extracted: { model: x.model, samples: x.samples.length, results: x.results.length }, created_by: user?.id || null }).select().single();
      if (error) throw error;
      const ids = {};
      for (const [n, s] of x.samples.entries()) {
        let card = s.product_id || null;
        if (card === "new") {
          const { data: c, error: ce } = await supabase.from("plm_review_products").insert({ org_id: orgId, name: s.new_name || s.name, brand: s.new_brand || null, category: s.new_cat || "other", is_ours: !!s.is_ours, program_id: s.is_ours ? s.program_id || null : null, created_by: user?.id || null }).select("id").single();
          if (ce) throw ce; card = c.id;
        }
        const { data: row, error: se } = await supabase.from("plm_lab_samples").insert({ org_id: orgId, report_id: rep.id, name: s.name, is_ours: !!s.is_ours, program_id: s.is_ours ? s.program_id || null : null,
          version_label: s.is_ours ? s.version_label || null : null, formulation_id: s.formulation_id || null, product_id: card, lab_code: s.lab_code, lot: s.lot, dose: s.dose, received_on: s.received_on, sort: n }).select("id").single();
        if (se) throw se; ids[s.key] = row.id;
      }
      const rows = x.results.filter((r) => ids[r.sample]).map((r) => ({ org_id: orgId, report_id: rep.id, sample_id: ids[r.sample], metric: r.metric, label: r.label, fabric: r.fabric, substrate: r.substrate, stain: r.stain, cycle: r.cycle, value: r.value, std_dev: r.std_dev }));
      for (let k = 0; k < rows.length; k += 500) { const { error: re } = await supabase.from("plm_lab_results").insert(rows.slice(k, k + 500)); if (re) throw re; }
      setSaved((v) => [...v, rp.title]);
      if (i + 1 < files.length) { setI(i + 1); setSt("pick"); } else { setSt("done"); onSaved?.(); }
    } catch (e) { setErr(e.message || String(e)); setSt("review"); }
  };
  const skip = async () => { if (x?.file_path) await supabase.storage.from("lab-reports").remove([x.file_path]); if (i + 1 < files.length) { setI(i + 1); setSt("pick"); setErr(null); } else { setSt("done"); onSaved?.(); } };

  const counts = x ? Object.entries(x.results.reduce((m, r) => { m[r.metric] = (m[r.metric] || 0) + 1; return m; }, {})) : [];
  const M = { sri: "SRI", stain_delta_e: "stain Delta E", redeposition_delta_e: "redeposition", wi: "whiteness", wi_delta: "whiteness change", yi: "yellowness", yi_delta: "yellowness change", other: "other" };
  return <Modal title={st === "review" || st === "saving" ? `Check what was read${files.length > 1 ? ` (${i + 1} of ${files.length})` : ""}` : "Upload lab reports"} onClose={onClose} width={980} footer={st === "review" || st === "saving" ? <>
    <button className="hw-btn ghost" onClick={skip} disabled={st === "saving"}>Skip this report</button><span style={{ flex: 1 }} />
    {!ok && <span style={{ fontSize: 12.5, color: "var(--coral)" }}>Pick or create a product card for each competitor.</span>}
    <button className="hw-btn primary" disabled={!ok || st === "saving"} onClick={save}>{st === "saving" ? "Saving…" : `Save ${x?.results.length || 0} results`}</button></> : st === "done" ? <button className="hw-btn primary" onClick={onClose}>Done</button> : null}>
    {st === "pick" && !files.length && <label className="lab-drop">
      <Icon name="clip" size={20} /><b>Choose lab report PDFs</b><span>Stain removal, greying, yellowing or any other test. Each is read, matched to your products and competitors, and shown to you before it's saved.</span>
      <input type="file" accept="application/pdf,.pdf" multiple onChange={(e) => { const f = [...(e.target.files || [])]; if (f.length) { setFiles(f); setI(0); setSaved([]); } }} />
    </label>}
    {st === "reading" && <div className="lab-wait"><span className="lab-spin" />Reading {files[i]?.name}… longer reports can take a few minutes.</div>}
    {st === "done" && <div className="lab-wait" style={{ color: "var(--ink)" }}><Icon name="check" size={18} />Saved {saved.length} report{saved.length === 1 ? "" : "s"}: {saved.join("; ")}.</div>}
    {err && <div className="lab-err">{err}{st === "pick" && files.length > 0 && <> <button className="hw-btn sm" onClick={() => read(files[i])}>Try again</button> <button className="hw-btn ghost sm" onClick={skip}>Skip</button></>}</div>}
    {x && (st === "review" || st === "saving") && <div className="lab-review">
      {dupe && <div className="lab-warn">A {LAB_TYPES[x.report.report_type].toLowerCase()} report from this lab project was already saved on {fmtD(dupe.created_at)} ("{dupe.title}"). Saving again will add it twice; skip it if it's the same report.</div>}
      <div className="lab-rf">
        <label className="wide">Title<input className="hw-input" value={x.report.title} onChange={(e) => setX({ ...x, report: { ...x.report, title: e.target.value } })} /></label>
        <label>Test<select className="hw-input" value={x.report.report_type} onChange={(e) => setX({ ...x, report: { ...x.report, report_type: e.target.value } })}>{Object.entries(LAB_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Lab<input className="hw-input" value={x.report.lab || ""} onChange={(e) => setX({ ...x, report: { ...x.report, lab: e.target.value } })} /></label>
        <label>Tested<input className="hw-input" type="date" value={x.report.tested_on || ""} onChange={(e) => setX({ ...x, report: { ...x.report, tested_on: e.target.value || null } })} /></label>
        <label>Reported<input className="hw-input" type="date" value={x.report.reported_on || ""} onChange={(e) => setX({ ...x, report: { ...x.report, reported_on: e.target.value || null } })} /></label>
      </div>
      {x.report.summary && <p className="lab-summary">{x.report.summary}</p>}
      <Conditions c={x.report.conditions || {}} />
      <div className="hw-eyebrow" style={{ margin: "14px 0 6px" }}>Products tested</div>
      {x.samples.map((s) => {
        const conf = s.is_ours ? (s.ai_prog && s.program_id === s.ai_prog ? s.confidence : null) : (s.ai_card && s.product_id === s.ai_card ? s.confidence : null);
        const badge = s.is_ours ? (!s.program_id ? ["Pick our program", "amber"] : conf == null ? ["Your choice", "slate"] : conf >= 0.8 ? ["Matched", "green"] : ["Check this match", "amber"])
          : s.product_id === "new" ? ["New competitor card", "blue"] : conf == null ? ["Your choice", "slate"] : conf >= 0.8 ? ["Matched", "green"] : ["Check this match", "amber"];
        const pool = cards.filter((c) => !!c.is_ours === !!s.is_ours).sort((a, b) => (b.category === s.new_cat ? 1 : 0) - (a.category === s.new_cat ? 1 : 0));
        return <div key={s.key} className="lab-sm">
          <div className="lab-sm-h"><b>{s.name}</b><Chip t={badge[1]}>{badge[0]}</Chip><span style={{ flex: 1 }} />
            <Seg value={s.is_ours ? "ours" : "comp"} options={[["ours", "Ours"], ["comp", "Competitor"]]} onChange={(v) => upd(s.key, v === "ours" ? { is_ours: true, product_id: "" } : { is_ours: false, program_id: "", product_id: s.ai_card || "new" })} /></div>
          <div className="lab-sm-sub">{[s.lab_code, s.lot && `lot ${s.lot}`, s.dose, s.received_on && `received ${fmtD(s.received_on)}`].filter(Boolean).join(" · ")}{s.reason ? ` · ${s.reason}` : ""}</div>
          <div className="lab-sm-f">
            {s.is_ours && <>
              <label>Program<select className="hw-input" value={s.program_id} onChange={(e) => { upd(s.key, { program_id: e.target.value }); loadForms(e.target.value); }}><option value="">— Not linked to a program —</option>{programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <label>Version<input className="hw-input" value={s.version_label || ""} list={"lab-v-" + s.key} placeholder="e.g. V-24" onChange={(e) => upd(s.key, { version_label: e.target.value })} />
                <datalist id={"lab-v-" + s.key}>{(forms[s.program_id] || []).map((f) => <option key={f.id} value={f.version || f.name} />)}</datalist></label>
            </>}
            <label>{s.is_ours ? "Product card (optional)" : "Competitor card"}<select className="hw-input" value={s.product_id} onChange={(e) => upd(s.key, { product_id: e.target.value })}>
              {s.is_ours && <option value="">— None —</option>}
              <option value="new">+ New card…</option>
              {pool.map((c) => <option key={c.id} value={c.id}>{c.brand ? c.brand + " " : ""}{c.name}{c.category !== s.new_cat ? ` (${(CATS.find(([k]) => k === c.category) || [, c.category])[1]})` : ""}</option>)}</select></label>
            {s.product_id === "new" && <>
              <label>Brand<input className="hw-input" value={s.new_brand} onChange={(e) => upd(s.key, { new_brand: e.target.value })} /></label>
              <label>Name<input className="hw-input" value={s.new_name} onChange={(e) => upd(s.key, { new_name: e.target.value })} /></label>
              <label>Category<select className="hw-input" value={s.new_cat} onChange={(e) => upd(s.key, { new_cat: e.target.value })}>{CATS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            </>}
          </div>
        </div>;
      })}
      <div className="lab-sub" style={{ marginTop: 10 }}>Read {x.results.length} results: {counts.map(([k, v]) => `${v} ${M[k] || k}`).join(", ")}. Check a few against the PDF; you can delete and re-upload a report at any time.</div>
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
        <div className="lab-card-h"><b>Latest {LAB_TYPES[r.report_type].toLowerCase()}</b><span>{r.lab} · {fmtD(r.reported_on)}</span><span style={{ flex: 1 }} /><button className="hw-btn ghost sm" onClick={() => setOpen(r)}>Details and PDF</button></div>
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
      <div className="lab-card"><div className="lab-card-h"><b>Reports</b><span style={{ flex: 1 }} /><Seg value={type} options={[["all", "All"], ...Object.entries(LAB_TYPES)]} onChange={setType} /></div>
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
@container lab (max-width: 720px){
  .lab{padding:12px 14px 30px}
  .lab-row{grid-template-columns:minmax(0,1fr) 64px}.lab-row .lab-stain{grid-column:1 / -1}.lab-row.head span:nth-child(2){display:none}
  .lab-li{grid-template-columns:minmax(0,1fr)}.lab-li-d{order:2}
  .lab-rf{grid-template-columns:1fr 1fr}
}
`;
