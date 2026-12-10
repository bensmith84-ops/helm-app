"use client";
// PLM → Reviews: customer surveys on a product card. A survey export (SurveyMonkey
// xlsx/csv, or any one-row-header export) is summarised in the browser, so
// respondent details never leave the page, then stored on the card. Surveys feed
// the card's read-out, the category opportunity scan and the program copilot, and
// sit side by side here for comparing products.
import { useMemo, useState } from "react";
import { callReviews } from "../lib/rdAdvisor";
import { parseSurveyFile, surveyProductHint } from "../lib/surveyParse";
import { Icon, Modal } from "./work/ui";

export const SV_CSS = `
.sv-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:10px 0 14px}
.sv-tiles>div{border:1px solid var(--line);border-radius:12px;padding:10px 12px;min-width:0}
.sv-tiles small{display:block;font-size:11px;color:var(--ink3);text-transform:uppercase;letter-spacing:.05em;font-weight:650}
.sv-tiles b{font-size:21px;font-weight:750;font-variant-numeric:tabular-nums}
.sv-tiles span{display:block;font-size:12px;color:var(--ink3)}
.sv-bar{display:grid;grid-template-columns:minmax(0,1fr) 120px 48px;gap:10px;align-items:center;padding:5px 0;font-size:13px}
.sv-bar .pm-meter{margin:0}
.sv-bar em{font-style:normal;font-variant-numeric:tabular-nums;text-align:right;font-weight:650}
.sv-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}
.sv-q{border-top:1px solid var(--line);padding:10px 0}.sv-q:first-child{border-top:none}
.sv-q>b{display:block;font-size:13px;font-weight:650;margin-bottom:4px}
.sv-q small{color:var(--ink3);font-weight:500}
.sv-mrow{font-size:12.5px;color:var(--ink2);padding:3px 0;line-height:1.45}
.sv-quote{font-size:12.5px;color:var(--ink2);font-style:italic;padding:3px 0}
.sv-pick{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}
.sv-cmp td.lab{text-align:left;white-space:normal;min-width:180px}
@container rv (max-width:640px){.sv-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.sv-two{grid-template-columns:minmax(0,1fr)}.sv-bar{grid-template-columns:minmax(0,1fr) 70px 44px}}
`;

const pc = (v) => (v == null ? "–" : `${Math.round(v)}%`);
const top2Col = (v) => (v == null ? "var(--ink4,#9aa)" : v >= 85 ? "var(--green)" : v >= 75 ? "var(--accent)" : v >= 65 ? "var(--amber)" : "var(--coral)");
const probCol = (v) => (v == null ? "var(--ink4,#9aa)" : v >= 20 ? "var(--coral)" : v >= 10 ? "var(--amber)" : "var(--green)");
const betterCol = (v) => (v == null ? "var(--ink4,#9aa)" : v >= 50 ? "var(--green)" : v >= 35 ? "var(--accent)" : "var(--amber)");
const npsCol = (v) => (v == null ? "var(--ink3)" : v >= 50 ? "var(--green)" : v >= 30 ? "var(--accent)" : v >= 0 ? "var(--amber)" : "var(--coral)");
const fmtDay = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");
const screens = (s) => (s.questions || []).filter((q) => q.screened_out?.length);

export function surveyParts(s) {
  const rated = []; const issues = [];
  for (const q of s.questions || []) if (q.type === "matrix") for (const r of q.rows || []) { if (r.yes != null) issues.push({ label: r.row, v: r.yes, n: r.answered }); else if (r.top2 != null) rated.push({ label: r.row, v: r.top2, bad: r.bottom2, n: r.answered }); }
  return { rated: rated.sort((a, b) => a.v - b.v), issues: issues.sort((a, b) => b.v - a.v) };
}
const isHeadlineQ = (q) => /overall.*satisf|how satisfied|re-?purchase|buy (it )?again|recommend|compared (to|with)/i.test(q.q);

export function SurveyChip({ p }) {
  const n = (p.surveys || []).reduce((a, s) => a + (s.completed || 0), 0);
  if (!(p.surveys || []).length) return null;
  const h = p.surveys[p.surveys.length - 1].headline || {};
  return <span title={`${p.surveys.length} customer survey${p.surveys.length === 1 ? "" : "s"}, ${n} completed responses`}>Survey · {n} responses{h.nps != null ? ` · NPS ${h.nps}` : ""}</span>;
}

// ───────── On a card ─────────
export function SurveyPanel({ p, busy, run, onChanged }) {
  const list = p.surveys || [];
  const [i, setI] = useState(list.length - 1); const [imp, setImp] = useState(false); const [sure, setSure] = useState(false);
  const s = list[Math.min(Math.max(i, 0), list.length - 1)];
  if (!list.length) return <section className="pm-card">
    <h4>Customer surveys</h4>
    <div className="az-empty"><span>Import a survey of this product's customers (a SurveyMonkey export, or any xlsx/csv of answers). Satisfaction, repurchase, NPS, ratings by aspect and problem rates sit here and feed the read-out and the opportunity scan. Respondent details stay on your computer.</span><button className="hw-btn sm" onClick={() => setImp(true)}>Import survey</button></div>
    {imp && <SurveyImportModal products={[p]} fixed={p} onClose={() => setImp(false)} onDone={onChanged} run={run} />}
  </section>;
  const h = s.headline || {}; const { rated, issues } = surveyParts(s);
  const other = (s.questions || []).filter((q) => !isHeadlineQ(q) && (q.type !== "matrix" || (q.rows || []).every((r) => r.yes == null && r.top2 == null)));
  const remove = async () => { if (!sure) { setSure(true); return; } setSure(false); await run("sv" + p.id, { action: "survey_remove", product_id: p.id, survey_id: s.id }); setI(list.length - 2); onChanged?.(); };
  return <section className="pm-card">
    <div className="az-h"><h4>Customer survey <span>{s.title}</span></h4><span className="sp" />
      {list.length > 1 && <select className="hw-input" style={{ height: 28, fontSize: 12, width: "auto" }} value={i} onChange={(e) => setI(Number(e.target.value))} aria-label="Survey">{list.map((x, k) => <option key={x.id} value={k}>{x.title}{x.fielded_to ? ` · ${fmtDay(x.fielded_to)}` : ""}</option>)}</select>}
      <button className="hw-btn ghost sm" onClick={() => setImp(true)}>Import survey</button>
      <button className={"hw-btn ghost sm" + (sure ? " danger" : "")} onClick={remove} title="Remove this survey from the card">{sure ? "Click again to remove" : <Icon name="trash" size={13} />}</button>
    </div>
    <div className="az-sub"><b style={{ color: "var(--ink2)" }}>{s.completed} completed</b> of {s.respondents} who started{s.excluded_low_quality ? ` (${s.excluded_low_quality} low-quality left out)` : ""}{s.fielded_from ? `, ${fmtDay(s.fielded_from)} to ${fmtDay(s.fielded_to)}` : ""}. Customers who were asked, so it measures every aspect directly rather than only what reviewers choose to mention.{s.completed < 100 ? " A small base: read differences of a few points as noise." : ""}</div>
    {screens(s).map((q, k) => <div key={k} className="pm-warn"><Icon name="alert" size={14} /><span>Screener: everyone who answered <b>{q.screened_out.join(" or ")}</b> to "{q.q}" stopped there ({pc(q.options.filter((o) => q.screened_out.includes(o.label)).reduce((a, o) => a + (o.share || 0), 0))} of people). The answers below come only from the rest.</span></div>)}
    <div className="sv-tiles">
      <div><small>Satisfied</small><b style={{ color: top2Col(h.satisfied) }}>{pc(h.satisfied)}</b><span>very satisfied or satisfied</span></div>
      <div><small>Would repurchase</small><b style={{ color: top2Col(h.repurchase) }}>{pc(h.repurchase)}</b><span>very likely or likely</span></div>
      <div><small>NPS</small><b style={{ color: npsCol(h.nps) }}>{h.nps ?? "–"}</b><span>{h.nps_n ? `from ${h.nps_n} answers` : "not asked"}</span></div>
      <div><small>Vs their last product</small><b style={{ color: betterCol(h.better_than_previous) }}>{pc(h.better_than_previous)}</b><span>{h.better_than_previous != null ? `better · ${pc(h.worse_than_previous)} worse` : "not asked"}</span></div>
    </div>
    <div className="sv-two">
      {rated.length > 0 && <div><h4 style={{ margin: "0 0 6px" }}>Satisfaction by aspect <span>% satisfied, weakest first</span></h4>
        {rated.map((a) => <div key={a.label} className="sv-bar" title={`${a.n} answers${a.bad != null ? `, ${pc(a.bad)} dissatisfied` : ""}`}><span>{a.label}</span><div className="pm-meter"><i style={{ width: `${a.v}%`, background: top2Col(a.v) }} /></div><em style={{ color: top2Col(a.v) }}>{pc(a.v)}</em></div>)}</div>}
      {issues.length > 0 && <div><h4 style={{ margin: "0 0 6px" }}>Problems customers had <span>% saying yes</span></h4>
        {issues.map((a) => <div key={a.label} className="sv-bar" title={`${a.n} answers`}><span>{a.label}</span><div className="pm-meter"><i style={{ width: `${Math.min(100, a.v * 2)}%`, background: probCol(a.v) }} /></div><em style={{ color: probCol(a.v) }}>{pc(a.v)}</em></div>)}</div>}
    </div>
    {other.length > 0 && <details style={{ marginTop: 12 }}><summary style={{ fontSize: 12.5, fontWeight: 650, cursor: "pointer" }}>Every other question ({other.length})</summary>
      <div style={{ marginTop: 6 }}>{other.map((q, k) => <div key={k} className="sv-q"><b>{q.q} <small>{q.answered} answered{q.type === "multi" ? " · pick any" : ""}</small></b>
        {q.type === "text" ? (q.quotes || []).slice(0, 12).map((t, j) => <div key={j} className="sv-quote">"{t}"</div>)
          : q.type === "matrix" ? (q.rows || []).map((r) => <div key={r.row} className="sv-mrow"><b style={{ fontWeight: 600 }}>{r.row}:</b> {(r.options || []).filter((o) => o.count).map((o) => `${o.label} ${pc(o.share)}`).join(" · ")}</div>)
          : q.type === "nps" || q.type === "scale" ? <div className="sv-mrow">{q.type === "nps" ? `NPS ${q.nps}: ${pc(q.promoters)} promoters, ${pc(q.passives)} passives, ${pc(q.detractors)} detractors` : `Average ${q.mean} (${q.min} to ${q.max})`}</div>
          : (q.options || []).map((o) => <div key={o.label} className="sv-bar"><span>{o.label}{q.screened_out?.includes(o.label) ? " (screened out)" : ""}</span><div className="pm-meter"><i style={{ width: `${o.share || 0}%`, background: "var(--accent)" }} /></div><em>{pc(o.share)}</em></div>)}
        {(q.other || []).slice(0, 8).map((t, j) => <div key={j} className="sv-quote">"{t}"</div>)}
      </div>)}</div></details>}
    {imp && <SurveyImportModal products={[p]} fixed={p} onClose={() => setImp(false)} onDone={onChanged} run={run} />}
  </section>;
}

// ───────── Import ─────────
export function SurveyImportModal({ products, fixed, onClose, onDone, run }) {
  const [s, setS] = useState(null); const [err, setErr] = useState(null); const [pid, setPid] = useState(fixed?.id || "");
  const [read, setRead] = useState(true); const [busy, setBusy] = useState(false); const [done, setDone] = useState(null);
  const cards = useMemo(() => (products || []).slice().sort((a, b) => Number(b.is_ours) - Number(a.is_ours) || a.name.localeCompare(b.name)), [products]);
  const load = async (f) => {
    setErr(null); setS(null);
    try {
      const out = await parseSurveyFile(f); setS(out);
      if (!fixed) { // match the card the questions name ("…the Fragrance Free Pure Clean Dishwasher Tablets")
        const hint = (surveyProductHint(out) || "").toLowerCase(); const words = hint.split(/\W+/).filter((w) => w.length > 2);
        const best = cards.map((c) => [c, words.filter((w) => `${c.brand || ""} ${c.name}`.toLowerCase().includes(w)).length + (c.is_ours ? 0.5 : 0)]).sort((a, b) => b[1] - a[1])[0];
        if (best && best[1] >= 2) setPid(best[0].id);
      }
    } catch (e) { setErr(e.message || "Couldn't read that file."); }
  };
  const go = async () => {
    setBusy(true); setErr(null);
    const r = await (run ? run("svi" + pid, { action: "survey_import", product_id: pid, data: s }) : callReviews({ action: "survey_import", product_id: pid, data: s }));
    if (!r.success) { setBusy(false); setErr(r.error); return; }
    onDone?.();
    if (read) { setDone("Imported. Reading the card again with the survey…"); const a = await (run ? run("a" + pid, { action: "analyze", product_id: pid }) : callReviews({ action: "analyze", product_id: pid })); setDone(a.success ? "Imported, and the read-out now includes the survey." : `Imported. The read-out didn't finish: ${a.error}`); onDone?.(); }
    else setDone("Imported.");
    setBusy(false);
  };
  const h = s?.headline || {}; const parts = s ? surveyParts(s) : null;
  return <Modal title="Import a customer survey" onClose={onClose} width={720} footer={done && !busy ? <button className="hw-btn primary" onClick={onClose}>Done</button> : <>
    <label style={{ flex: 1, display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />Read the card again with the survey</label>
    <button className="hw-btn primary" disabled={!s || !pid || busy} onClick={go}>{busy ? "Importing…" : "Import"}</button></>}>
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)", lineHeight: 1.5 }}>A SurveyMonkey export (All responses, expanded, .xlsx or .csv) or any spreadsheet with one row per respondent. Helm summarises it here in your browser: emails, IP addresses, names and IDs are dropped, low-quality responses SurveyMonkey flagged are left out, and only totals, percentages and scrubbed open answers are saved.</p>
      <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} aria-label="Survey file" />
      {err && <div style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div>}
      {s && <div className="rv-card" style={{ padding: 12, margin: 0 }}>
        <b>{s.title}</b>
        <div style={{ fontSize: 12.5, color: "var(--ink3)", margin: "2px 0 8px" }}>{s.respondents} respondents, {s.completed} completed{s.excluded_low_quality ? `, ${s.excluded_low_quality} low-quality left out` : ""}{s.fielded_from ? ` · ${fmtDay(s.fielded_from)} to ${fmtDay(s.fielded_to)}` : ""} · {s.questions.length} questions</div>
        <div style={{ fontSize: 13, color: "var(--ink2)", lineHeight: 1.6 }}>Satisfied {pc(h.satisfied)} · Would repurchase {pc(h.repurchase)}{h.nps != null ? ` · NPS ${h.nps}` : ""}{parts.rated.length ? ` · weakest aspect: ${parts.rated[0].label} (${pc(parts.rated[0].v)})` : ""}{parts.issues.length ? ` · top problem: ${parts.issues[0].label} (${pc(parts.issues[0].v)})` : ""}</div>
        {screens(s).map((q, k) => <div key={k} style={{ fontSize: 12.5, color: "var(--amber)", marginTop: 6 }}>Screener found: people answering {q.screened_out.join(" or ")} to "{q.q}" didn't continue.</div>)}
      </div>}
      {s && !fixed && <label className="hw-field"><span>Product card</span><select className="hw-input" value={pid} onChange={(e) => setPid(e.target.value)}><option value="">Choose the product this survey is about…</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.is_ours ? "Ours · " : ""}{c.brand ? c.brand + " " : ""}{c.name}</option>)}</select>{surveyProductHint(s) && <small style={{ fontSize: 12 }}>The questions are about "{surveyProductHint(s)}".</small>}</label>}
      {done && <div style={{ fontSize: 13, color: /didn't/.test(done) ? "var(--coral)" : "var(--green)" }}>{done}</div>}
    </div>
  </Modal>;
}

// ───────── Side by side ─────────
// Every surveyed card in view: headline numbers, then aspects and problems by the
// same wording (surveys that asked the same thing line up in one row).
export function SurveyCompare({ products, onOpen }) {
  const cols = (products || []).filter((p) => (p.surveys || []).length).map((p) => ({ p, s: p.surveys[p.surveys.length - 1] }));
  if (!cols.length) return null;
  const parts = cols.map((c) => surveyParts(c.s));
  const rows = (key) => [...new Set(parts.flatMap((x) => x[key].map((a) => a.label)))];
  const val = (k, key, label) => parts[k][key].find((a) => a.label === label)?.v;
  const cell = (v, col) => (v == null ? <span style={{ color: "var(--ink4,#9aa)" }}>–</span> : <span className="rv-sc" style={{ background: col(v) }}>{Math.round(v)}</span>);
  const head = [["Completed responses", (c) => c.s.completed, null], ["Satisfied (%)", (c) => c.s.headline?.satisfied, top2Col], ["Would repurchase (%)", (c) => c.s.headline?.repurchase, top2Col], ["NPS", (c) => c.s.headline?.nps, npsCol], ["Better than last product (%)", (c) => c.s.headline?.better_than_previous, betterCol]];
  return <div className="rv-card">
    <div className="rv-h"><Icon name="chart" size={16} style={{ color: "var(--accent)" }} />Customer surveys<span className="sp" /><span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>Latest survey per product · aspects % satisfied · problems % who had them</span></div>
    <div className="rv-mx sv-cmp"><table>
      <thead><tr><th>Measure</th>{cols.map(({ p, s }) => <th key={p.id} style={p.is_ours ? { color: "var(--accent-ink)" } : null}><button className="rv-link" style={{ font: "inherit", color: "inherit" }} onClick={() => onOpen?.(p)}>{p.brand ? `${p.brand} ` : ""}{p.name}{p.is_ours ? " (ours)" : ""}</button><div style={{ fontWeight: 400 }}>{s.fielded_to ? fmtDay(s.fielded_to) : ""}</div></th>)}</tr></thead>
      <tbody>
        {head.map(([l, f, col]) => <tr key={l}><td className="lab" style={{ fontWeight: 600 }}>{l}</td>{cols.map((c) => <td key={c.p.id}>{col ? cell(f(c), col) : <b>{f(c) ?? "–"}</b>}</td>)}</tr>)}
        {rows("rated").map((l) => <tr key={"r" + l}><td className="lab">{l}</td>{cols.map((c, k) => <td key={c.p.id}>{cell(val(k, "rated", l), top2Col)}</td>)}</tr>)}
        {rows("issues").length > 0 && <tr><td className="lab" colSpan={cols.length + 1} style={{ fontSize: 11.5, color: "var(--ink3)", fontWeight: 650, textTransform: "uppercase", letterSpacing: ".05em", paddingTop: 12 }}>Problems</td></tr>}
        {rows("issues").map((l) => <tr key={"i" + l}><td className="lab">{l}</td>{cols.map((c, k) => <td key={c.p.id}>{cell(val(k, "issues", l), probCol)}</td>)}</tr>)}
      </tbody>
    </table></div>
    {cols.length === 1 && <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 8 }}>Only one product has a survey so far. Survey another (a competitor's users, or one of our other products) with the same questions and they line up here row by row.</div>}
  </div>;
}

export function SurveyButton({ products, run, onDone }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="hw-btn" onClick={() => setOpen(true)} title="Import a customer survey (SurveyMonkey or any xlsx/csv) onto a product card"><Icon name="download" size={14} style={{ transform: "rotate(180deg)" }} />Import survey</button>
    {open && <SurveyImportModal products={products} onClose={() => setOpen(false)} onDone={onDone} run={run} />}
  </>;
}

