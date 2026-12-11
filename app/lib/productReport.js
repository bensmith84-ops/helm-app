// Full product report: one of our products as a print-ready document to share.
// What customers say (published and unpublished reviews, support tickets, Amazon
// topics), the customer survey, competitors, the category's opportunities and
// AI formula recommendations. Opens in a new tab; "Save as PDF" in the print
// dialog gives the PDF. Letter size, page numbers in the footer.
import { surveyParts } from "../components/PLMSurveys";

const ATTR = { cleaning: "Cleaning", stain_removal: "Stain removal", dissolving: "Dissolving", residue: "Residue", scent: "Scent", skin_sensitivity: "Skin / sensitivity", fabric_care: "Fabric care", ease_of_use: "Ease of use", packaging: "Packaging", value: "Value", eco: "Eco credentials", consistency: "Consistency", subscription_shipping: "Subscription & shipping" };
const CAT = { laundry_sheets: "Laundry sheets", laundry_detergent: "Laundry detergent", dish_tabs: "Dish tabs", stain_remover: "Stain remover", toilet: "Toilet tablets", multi_surface: "Multi-surface", scent_booster: "Scent booster", other: "Other" };
const OPP_TYPE = { new_product: "New product", iterate: "Iterate ours", claim: "Claim", packaging: "Packaging", price: "Price", positioning: "Positioning" };
const PRIORITY = { now: "Now", next: "Next version", later: "Later" };
const STAGE = { ideation: "Ideation", concept: "Concept", feasibility: "Feasibility", development: "Development", optimization: "Optimization", validation: "Validation", scale_up: "Scale-up", regulatory: "Regulatory", launch_ready: "Launch ready", launched: "Launched" };

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const day = (d) => (d ? new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "");
const short = (d) => (d ? new Date(String(d).length === 10 ? d + "T00:00:00" : d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
const pct = (v) => (v == null || !isFinite(v) ? "–" : `${Math.round(v)}%`);
const star = (v) => (v == null || v === "" ? "–" : `${Number(v).toFixed(2).replace(/0$/, "")}★`);
const tone = (v) => (v == null ? "#8a8f98" : v >= 4.2 ? "#15803d" : v >= 3.4 ? "#1d4ed8" : v >= 2.6 ? "#b45309" : "#b91c1c");
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t; };
const nameOf = (p) => (p.brand && !String(p.name || "").toLowerCase().startsWith(String(p.brand).toLowerCase()) ? `${p.brand} ${p.name}` : p.name);
// Column labels that tell products apart: drop the brand every product shares
// ("Earth Breeze …"), keep the rest in full so similar names still differ.
export function shortNames(ps) {
  const names = ps.map(nameOf);
  const brand = ps.length > 1 && ps.every((p) => p.brand && p.brand === ps[0].brand) ? String(ps[0].brand) : null;
  return names.map((n) => (brand && String(n).toLowerCase().startsWith(brand.toLowerCase() + " ") ? String(n).slice(brand.length + 1) : n));
}
// Entries stored for a product, split the way the cards show them.
export function feedbackMix(st) {
  const n = st?.n || 0; const cx = st?.cx_n || 0; const unpub = st?.unpub_n || 0; const pubRated = st?.rated_n || 0;
  const pub = Math.max(0, n - cx - unpub);
  return { n, cx, unpub, pubRated, unrated: Math.max(0, pub - pubRated), pub };
}
const PROG_STAGE_ORDER = ["ideation", "concept", "feasibility", "development", "optimization", "validation", "scale_up", "regulatory", "launch_ready", "launched"];
function programsHtml(progs, heading = "Programs in this category") {
  if (!progs.length) return "";
  return `<h2 id="programs">${esc(heading)}<span>from PLM, ${progs.length} program${progs.length === 1 ? "" : "s"}</span></h2>
  <table><thead><tr><th style="width:30%">Program</th><th>Stage</th><th>Priority</th><th>Target launch</th><th>Stage tasks</th><th style="width:28%">Why it's here</th></tr></thead><tbody>
  ${progs.map((g) => { const si = PROG_STAGE_ORDER.indexOf(g.current_stage); return `<tr><td><b>${esc(g.name)}</b>${g.program_type ? `<div class="small">${esc(String(g.program_type).replace(/_/g, " "))}</div>` : ""}</td>
    <td>${esc(STAGE[g.current_stage] || g.current_stage || "–")}${si >= 0 ? `<div class="stg">${PROG_STAGE_ORDER.slice(0, 9).map((s, j) => `<i class="${j <= si ? "on" : ""}"></i>`).join("")}</div>` : ""}</td>
    <td style="text-transform:capitalize">${esc(g.priority || "–")}</td><td>${g.target_launch_date ? esc(short(g.target_launch_date)) : "–"}${g.target_launch_date && g.current_stage !== "launched" && new Date(g.target_launch_date) < new Date() ? ' <span class="small" style="color:#b91c1c">passed</span>' : ""}</td>
    <td>${g.tasks ? `${g.tasks.done}/${g.tasks.total} done${g.tasks.overdue ? ` <span class="small" style="color:#b91c1c">${g.tasks.overdue} overdue</span>` : ""}` : '<span class="small">no plan</span>'}</td>
    <td class="small">${esc(g.why || "")}</td></tr>`; }).join("")}
  </tbody></table>`;
}
export const productReportFile =(p) => `${nameOf(p)} - Product report - ${new Date().toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]+/g, "-");

function themes(list, color, n = 6) {
  return (list || []).slice(0, n).map((c) => `<div class="theme"><div class="th"><b>${esc(c.theme)}</b>${c.share != null ? `<span>${Math.round(c.share)}%</span>` : ""}</div>
    ${c.share != null ? `<div class="bar"><i style="width:${Math.min(100, Math.max(1, c.share))}%;background:${color}"></i></div>` : ""}
    ${(c.quotes || []).slice(0, 1).map((q) => `<div class="q">“${esc(clip(q, 220))}”</div>`).join("")}</div>`).join("") || '<p class="small">None recorded.</p>';
}

// The figures for the cover: published vs all feedback (incl. unpublished reviews).
export function reportKpis(p, st) {
  const pubRated = st?.rated_n || 0; const allRated = st?.all_rated_n || pubRated;
  return {
    retailer: p.published_rating, retailerN: p.published_count,
    pubAvg: st?.avg_rating ?? null, pubLow: pubRated ? (st.low_n / pubRated) * 100 : null, pubN: pubRated,
    unpub: st?.unpub_n || 0, allAvg: st?.all_avg ?? st?.avg_rating ?? null, allLow: allRated ? ((st?.all_low_n ?? st?.low_n ?? 0) / allRated) * 100 : null,
    tickets: st?.cx_n || 0,
  };
}

function surveyHtml(survey, id, heading) {
  {
    const h = survey.headline || {}; const { rated, issues } = surveyParts(survey);
    const bar = (a, color) => `<div class="sbar"><span>${esc(a.label)}</span><div class="bar"><i style="width:${Math.min(100, a.v)}%;background:${color}"></i></div><em>${pct(a.v)}</em></div>`;
    return `<h2 id="${id}">${esc(heading)}<span>${esc(survey.title || "")} · ${survey.completed || 0} completed responses${survey.fielded_to ? ` · ${short(survey.fielded_to)}` : ""}</span></h2>
    <div class="kpis four"><div class="kpi"><small>Satisfied</small><b>${pct(h.satisfied)}</b><span>very satisfied or satisfied</span></div>
      <div class="kpi"><small>Would repurchase</small><b>${pct(h.repurchase)}</b><span>very likely or likely</span></div>
      <div class="kpi"><small>NPS</small><b>${h.nps ?? "–"}</b><span>${h.nps_n ? `${h.nps_n} answers` : "not asked"}</span></div>
      <div class="kpi"><small>Vs their last product</small><b>${pct(h.better_than_previous)}</b><span>${h.better_than_previous != null ? `better · ${pct(h.worse_than_previous)} worse` : "not asked"}</span></div></div>
    <div class="two">${rated.length ? `<div><h3>Satisfaction by aspect <span class="small">% satisfied, weakest first</span></h3>${rated.map((a) => bar(a, a.v >= 85 ? "#15803d" : a.v >= 75 ? "#1d4ed8" : a.v >= 65 ? "#b45309" : "#b91c1c")).join("")}</div>` : ""}
      ${issues.length ? `<div><h3>Problems customers had <span class="small">% saying yes</span></h3>${issues.map((a) => bar({ ...a, v: a.v }, a.v >= 20 ? "#b91c1c" : a.v >= 10 ? "#b45309" : "#15803d")).join("")}</div>` : ""}</div>`;
  }
}

function compHtml(ready, opps, catLabel, isNew) {
  return ready.length ? `<h2 id="competitors">Competitors<span>${ready.length} tracked in ${esc(catLabel)}</span></h2>
    <table class="cmp"><thead><tr><th style="width:22%">Product</th><th style="width:8%">Rating</th><th>What customers say</th><th style="width:18%">Top praise</th><th style="width:18%">Top complaint</th><th style="width:12%">Evidence</th></tr></thead><tbody>
    ${ready.map(({ p: c, st: cs }) => { const ci = c.insights || {}; const ev = [c.amazon_insights ? "Amazon review topics" : null, cs?.n ? `${cs.n} public quotes` : null].filter(Boolean).join(" + ") || "–"; return `<tr><td><b>${esc(nameOf(c))}</b></td><td>${c.published_rating != null ? `${Number(c.published_rating).toFixed(1)}★${c.published_count ? `<br><span class="small">${Number(c.published_count).toLocaleString()}</span>` : ""}` : "–"}</td><td>${esc(clip(ci.summary, 260))}</td><td>${esc((ci.praise || [])[0]?.theme || "–")}${(ci.praise || [])[0]?.share != null ? ` <span class="small">${Math.round(ci.praise[0].share)}%</span>` : ""}</td><td>${esc((ci.complaints || [])[0]?.theme || "–")}${(ci.complaints || [])[0]?.share != null ? ` <span class="small">${Math.round(ci.complaints[0].share)}%</span>` : ""}</td><td class="small">${esc(ev)}</td></tr>`; }).join("")}
    </tbody></table>
    <p class="small" style="margin-top:6pt">Competitor evidence is only what the public can see, and brands moderate reviews on their own sites. Amazon review topics are the least filtered source.${isNew ? "" : ' Our figures elsewhere in this report also include support tickets and unpublished reviews, so the "who wins" scores below judge every product on public evidence only.'}</p>
    ${(opps?.matrix || []).length ? (() => { const cols = (opps.products || []).filter((x) => opps.matrix.some((m) => m.scores && m.scores[x.id] != null)); return `<h3 style="margin-top:14pt">Who wins on what <span class="small">AI scores from review language, 1–5</span></h3>
      <table class="mx"><thead><tr><th>Attribute</th>${cols.map((x) => `<th class="${x.is_ours ? "ours" : ""}">${esc(clip(nameOf(x), 34))}${x.is_ours ? " (ours)" : ""}</th>`).join("")}</tr></thead><tbody>
      ${opps.matrix.map((m) => `<tr><td><b>${esc(ATTR[m.attribute] || m.attribute)}</b>${m.note ? `<div class="small">${esc(clip(m.note, 160))}</div>` : ""}</td>${cols.map((x) => { const v = m.scores?.[x.id]; return `<td class="sc" style="color:${tone(v)}">${v == null ? "–" : Number(v).toFixed(1)}</td>`; }).join("")}</tr>`).join("")}
      </tbody></table>`; })() : ""}` : "";
}
function oppHtml(opps, ids, flag) {
  const oppList = opps?.opportunities || [];
  return oppList.length ? `<h2 id="opportunities" class="pb">Opportunities<span>Helm's category scan${opps?.finished_at ? `, ${short(opps.finished_at)}` : ""}</span></h2>
    ${opps.summary ? `<p class="lead">${esc(opps.summary)}</p>` : ""}
    ${oppList.map((o, i) => `<div class="opp"><div class="opp-h"><span class="n">${i + 1}</span><div><b>${esc(o.title)}</b><div class="tags"><span class="tag">${esc(OPP_TYPE[o.type] || o.type)}</span>${o.size ? `<span class="tag ${o.size}">${esc(o.size)} impact</span>` : ""}${(o.target_product_ids || []).some((x) => ids.includes(x)) ? `<span class="tag ours">${esc(flag)}</span>` : ""}</div></div></div>
      <p>${esc(o.insight)}</p>
      ${(o.evidence || []).filter((e) => e.quote).slice(0, 2).map((e) => `<div class="q">“${esc(clip(e.quote, 220))}” <span class="small">— ${esc(e.product)}</span></div>`).join("")}
      ${o.brief ? `<div class="brief"><b>Brief</b> ${esc(clip(o.brief, 700))}</div>` : ""}</div>`).join("")}` : "";
}
function recHtml(recs, at, sub) {
  return recs ? `<h2 id="formula" class="pb">Formula recommendations<span>${esc(sub)}${at ? ` · ${short(at)}` : ""}</span></h2>
    <p class="lead"><b>${esc(recs.headline)}</b></p>
    ${recs.current_formula ? `<p class="note">${esc(recs.current_formula)}</p>` : ""}
    ${(recs.diagnosis || []).length ? `<h3>What's going wrong and why</h3><table><thead><tr><th style="width:26%">Problem customers report</th><th>Likely cause</th><th style="width:30%">Evidence</th><th style="width:9%">Confidence</th></tr></thead><tbody>${recs.diagnosis.map((d) => `<tr><td><b>${esc(d.problem)}</b></td><td>${esc(d.cause)}</td><td class="small">${esc(d.evidence || "")}</td><td>${esc(d.confidence || "")}</td></tr>`).join("")}</tbody></table>` : ""}
    ${(recs.recommendations || []).length ? `<h3 style="margin-top:12pt">Recommended changes</h3>${recs.recommendations.map((r, i) => `<div class="rec"><div class="opp-h"><span class="n">${i + 1}</span><div><b>${esc(r.change)}</b>${r.priority ? `<div class="tags"><span class="tag">${esc(PRIORITY[r.priority] || r.priority)}</span></div>` : ""}</div></div>
      <p>${esc(r.why)}</p>
      ${(r.ingredients || []).length ? `<table class="ing"><thead><tr><th>Ingredient</th><th>Role</th><th>Starting level</th></tr></thead><tbody>${r.ingredients.map((g) => `<tr><td>${esc(g.name)}</td><td>${esc(g.role || "")}</td><td>${esc(g.level || "")}</td></tr>`).join("")}</tbody></table>` : ""}
      ${r.trade_offs ? `<div class="small"><b>Trade-offs:</b> ${esc(r.trade_offs)}</div>` : ""}</div>`).join("")}` : ""}
    ${(recs.tests || []).length ? `<h3 style="margin-top:12pt">Tests before launch</h3><table><thead><tr><th style="width:30%">Test</th><th>Method</th><th style="width:30%">Pass</th></tr></thead><tbody>${recs.tests.map((t) => `<tr><td><b>${esc(t.test)}</b></td><td>${esc(t.method || "")}</td><td>${esc(t.pass || "")}</td></tr>`).join("")}</tbody></table>` : ""}
    ${(recs.claims || []).length ? `<h3 style="margin-top:12pt">Claims it could earn</h3><table><thead><tr><th style="width:40%">Claim</th><th>Evidence needed</th></tr></thead><tbody>${recs.claims.map((c) => `<tr><td><b>${esc(c.claim)}</b></td><td>${esc(c.needs || "")}</td></tr>`).join("")}</tbody></table>` : ""}
    ${(recs.open_questions || []).length ? `<h3 style="margin-top:12pt">Open questions</h3><ul>${recs.open_questions.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    <p class="small" style="margin-top:8pt">Starting points for the lab, not a finished formula. Every change needs testing before any claim.</p>` : "";
}
function reportCss(footer) {
  return `@page{size:Letter;margin:16mm 15mm 18mm;
  @bottom-left{content:"${footer}";font:8pt Inter,Arial,sans-serif;color:#8a8f98}
  @bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt Inter,Arial,sans-serif;color:#8a8f98}}
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:#16181d;font:9.6pt/1.5 Inter,"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:186mm;margin:0 auto}
.bar-top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #16181d;padding-bottom:6pt;margin-bottom:16pt;font-size:8.5pt;letter-spacing:.08em;text-transform:uppercase;color:#4b5160}
.bar-top b{color:#16181d;letter-spacing:.12em}
.eyebrow{font-size:8.5pt;letter-spacing:.1em;text-transform:uppercase;color:#4b5160;font-weight:600;margin-bottom:4pt}
h1{font-size:26pt;line-height:1.1;margin:0 0 6pt;letter-spacing:-.015em}
.sub{color:#4b5160;font-size:10pt;margin:0 0 16pt}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8pt;margin-bottom:14pt}
.kpi{border:1px solid #e3e5ea;border-radius:6pt;padding:8pt 10pt;break-inside:avoid}
.kpi small{display:block;font-size:7.3pt;letter-spacing:.08em;text-transform:uppercase;color:#6b7180;font-weight:600}
.kpi b{display:block;font-size:17pt;line-height:1.2;margin:2pt 0}
.kpi span{font-size:8.3pt;color:#4b5160}
.summary{font-size:11pt;line-height:1.6;margin:0 0 12pt;padding:10pt 12pt;background:#f5f6f8;border-left:3pt solid #16181d;border-radius:0 6pt 6pt 0}
.exec{margin:0 0 14pt;padding-left:14pt}.exec li{margin-bottom:4pt}
.toc{display:flex;flex-wrap:wrap;gap:4pt 14pt;font-size:8.5pt;color:#4b5160;margin:6pt 0 0;padding-top:8pt;border-top:1px solid #e3e5ea}
.toc a{color:#4b5160;text-decoration:none}
h2{font-size:13pt;margin:18pt 0 8pt;padding-bottom:5pt;border-bottom:1.5px solid #16181d;break-after:avoid}
h2 span{font-size:8.5pt;font-weight:400;margin-left:8pt;color:#8a8f98}
h3{font-size:10.5pt;margin:0 0 6pt;break-after:avoid}
.lead{font-size:10.5pt;line-height:1.55;margin:0 0 10pt}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16pt}
.theme{padding:6pt 0;border-top:1px solid #eef0f3;break-inside:avoid}.theme:first-of-type{border-top:none;padding-top:0}
.th{display:flex;gap:8pt;align-items:baseline}.th b{flex:1;font-weight:600}.th span{font-size:8.5pt;color:#6b7180;font-variant-numeric:tabular-nums;white-space:nowrap}
.bar{height:4pt;background:#eef0f3;border-radius:2pt;overflow:hidden;margin:4pt 0}.bar i{display:block;height:100%;border-radius:2pt}
.q{font-size:8.8pt;color:#4b5160;font-style:italic;border-left:1.5pt solid #d5d8de;padding-left:6pt;margin-top:3pt}
.note{font-size:8.8pt;color:#2b2f38;background:#fdf6e7;border:1px solid #f1e1b8;border-radius:5pt;padding:7pt 10pt;margin:0 0 10pt}
.attrs{display:grid;grid-template-columns:1fr 1fr;gap:6pt 16pt}
.attr{break-inside:avoid;padding-bottom:6pt;border-bottom:1px solid #eef0f3}
.ah{display:flex;align-items:baseline;gap:6pt}.ah b{flex:1;font-weight:600}.ah .s{font-weight:700;font-size:11pt;font-variant-numeric:tabular-nums}.ah .s small{font-size:7.5pt;color:#8a8f98;font-weight:500}
.attr p{margin:3pt 0 0;font-size:8.5pt;color:#4b5160}.attr em{font-style:normal;font-weight:600;color:#6b7180;margin-right:4pt}
.sbar{display:grid;grid-template-columns:1fr 70pt 30pt;gap:8pt;align-items:center;font-size:8.6pt;padding:2pt 0;break-inside:avoid}.sbar .bar{margin:0}.sbar em{font-style:normal;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
ul{margin:0;padding-left:14pt}li{margin-bottom:3pt}
.n{width:16pt;height:16pt;border-radius:50%;background:#16181d;color:#fff;font-size:8pt;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none;margin-top:1pt}
.opp,.rec{padding:9pt 0;border-top:1px solid #e3e5ea;break-inside:avoid}.opp:first-of-type{border-top:none}
.opp-h{display:flex;gap:8pt;align-items:flex-start}.opp-h b{font-size:10.5pt;display:block}
.opp p,.rec p{margin:5pt 0 0 24pt}.opp .q,.opp .brief,.rec table,.rec .small{margin-left:24pt}
.brief{font-size:8.6pt;color:#2b2f38;background:#f5f6f8;border-radius:5pt;padding:6pt 9pt;margin-top:5pt}.brief b{margin-right:4pt}
.tags{display:flex;gap:4pt;flex-wrap:wrap;margin-top:3pt}.tag{border:1px solid #d5d8de;border-radius:9pt;padding:0 6pt;font-size:7.8pt;color:#4b5160;text-transform:capitalize}
.tag.high{border-color:#15803d;color:#15803d}.tag.medium{border-color:#1d4ed8;color:#1d4ed8}.tag.ours{background:#16181d;color:#fff;border-color:#16181d;text-transform:none}
.chips{display:flex;flex-wrap:wrap;gap:4pt}.chip{border:1px solid #d5d8de;border-radius:10pt;padding:1.5pt 7pt;font-size:8.5pt;color:#2b2f38}
table{width:100%;border-collapse:collapse;font-size:8.5pt}
th{text-align:left;font-size:7.3pt;letter-spacing:.06em;text-transform:uppercase;color:#6b7180;font-weight:600;padding:4pt 6pt;border-bottom:1px solid #c9ccd3;vertical-align:bottom}
td{padding:5pt 6pt;border-bottom:1px solid #eef0f3;vertical-align:top}
tr{break-inside:avoid}
.mx th{text-transform:none;letter-spacing:0;font-size:7.5pt}.mx th.ours{color:#16181d}.mx td.sc{text-align:center;font-weight:700;font-variant-numeric:tabular-nums}
table.ing{margin-top:5pt;width:calc(100% - 24pt)}
td.src{white-space:nowrap;color:#4b5160;width:78pt}td.r{white-space:nowrap;width:36pt;font-weight:600}
.small{font-size:8pt;color:#6b7180}
.method{font-size:8.3pt;color:#4b5160}.method p{margin:0 0 5pt}
.pb{break-before:page}
.stg{display:flex;gap:1.5pt;margin-top:3pt}.stg i{width:8pt;height:3pt;background:#e3e5ea;border-radius:1pt}.stg i.on{background:#16181d}
.toolbar{position:sticky;top:0;background:#16181d;color:#fff;padding:8px 16px;display:flex;gap:12px;align-items:center;font:13px Inter,Arial,sans-serif;margin:-8px -8px 16px;z-index:2}
.toolbar button{background:#fff;color:#16181d;border:none;border-radius:6px;padding:6px 12px;font:600 13px Inter,Arial,sans-serif;cursor:pointer}
@media screen{body{padding:8px;background:#e9ebef}.page{background:#fff;padding:16mm 15mm;box-shadow:0 2px 14px rgba(0,0,0,.12);margin:0 auto 24px}}
@media print{.toolbar{display:none}a{color:inherit}}
`;
}

export function buildProductReportHtml({ product: p, stats: st, reviews = [], program, competitors = [], opps, recs }) {
  const ins = p.insights || {}; const k = reportKpis(p, st); const title = nameOf(p);
  const survey = (p.surveys || []).length ? p.surveys[p.surveys.length - 1] : null;
  const az = p.amazon_insights;
  const attrs = (ins.attributes || []).slice().sort((a, b) => (b.mention_share || 0) - (a.mention_share || 0));
  const ready = competitors.filter((c) => c.p.insights);
  const oppList = (opps?.opportunities || []);
  const ourOpps = oppList.filter((o) => (o.target_product_ids || []).includes(p.id));
  const toc = [["summary", "Summary"], ["customers", "What customers say"], az && ["amazon", "Amazon review topics"], survey && ["survey", "Customer survey"], ready.length && ["competitors", "Competitors"], oppList.length && ["opportunities", "Opportunities"], recs && ["formula", "Formula recommendations"], ["voices", "In customers' words"], ["sources", "Sources and method"]].filter(Boolean);

  // ── sections ──
  const unpubNote = k.unpub ? `<p class="note"><b>${k.unpub.toLocaleString()} reviews were rejected or are pending in moderation and were never published.</b> Published reviews average ${star(k.pubAvg)} with ${pct(k.pubLow)} at 1–2★; counting every review customers submitted, it's ${star(k.allAvg)} with ${pct(k.allLow)} at 1–2★. The read-out below includes them as customer feedback.</p>` : "";

  const execBullets = [
    ...(ins.product_ideas || []).slice(0, 1).map((x) => `Biggest fix from reviews: ${clip(x.idea, 220)}`),
    ...(recs?.headline ? [`Formula: ${clip(recs.headline, 240)}`] : []),
    ...(ourOpps.length ? ourOpps : oppList).slice(0, 3).map((o) => `${OPP_TYPE[o.type] || o.type}, ${o.size || ""} impact: ${o.title}`),
  ];

  const amazonSec = az ? `<h2 id="amazon">Amazon review topics<span>Amazon's own analysis of its reviews${az.from ? `, ${short(az.from)} to ${short(az.to)}` : ""}</span></h2>
    <div class="two"><div><h3>What lowers the rating</h3>${(az.negative || []).slice(0, 6).map((t) => `<div class="theme"><div class="th"><b>${esc(t.topic)}</b><span>${t.share != null ? pct(t.share) : (t.mentions || "") + " mentions"}${t.impact != null ? ` · ${t.impact > 0 ? "+" : ""}${Number(t.impact).toFixed(2)}★` : ""}</span></div>${(t.snippets || []).slice(0, 1).map((q) => `<div class="q">“${esc(clip(q, 200))}”</div>`).join("")}</div>`).join("") || '<p class="small">None.</p>'}</div>
    <div><h3>What lifts it</h3>${(az.positive || []).slice(0, 6).map((t) => `<div class="theme"><div class="th"><b>${esc(t.topic)}</b><span>${t.share != null ? pct(t.share) : (t.mentions || "") + " mentions"}${t.impact != null ? ` · ${t.impact > 0 ? "+" : ""}${Number(t.impact).toFixed(2)}★` : ""}</span></div>${(t.snippets || []).slice(0, 1).map((q) => `<div class="q">“${esc(clip(q, 200))}”</div>`).join("")}</div>`).join("") || '<p class="small">None.</p>'}</div></div>` : "";

  const surveySec = survey ? surveyHtml(survey, "survey", "Customer survey") : "";
  const compSec = compHtml(ready, opps, CAT[p.category] || p.category);
  const oppSec = oppHtml(opps, [p.id], "This product");
  const recSec = recHtml(recs, p.formula_recs_at, "AI, from customer feedback" + (recs?.program_id ? " and the program's formula data" : ""));
  const pool = reviews.filter((r) => (r.body || "").trim().length > 30);
  const low = pool.filter((r) => r.rating != null && r.rating <= 2 && !r.moderation).slice(0, 6);
  const unp = pool.filter((r) => r.moderation === "rejected" || r.moderation === "pending").slice(0, 6);
  const tix = pool.filter((r) => r.source === "cx").slice(0, 6);
  const high = pool.filter((r) => r.rating != null && r.rating >= 4 && !r.moderation).slice(0, 6);
  const vRows = (list, label) => list.map((r) => `<tr><td class="r">${r.rating != null ? `${r.rating}★` : "Ticket"}</td><td class="src">${label}</td><td>${r.title ? `<b>${esc(clip(r.title, 80))}</b> ` : ""}${esc(clip(r.body, 420))}</td></tr>`).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(productReportFile(p))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
${reportCss(`${esc(title).replace(/"/g, "'")} · Product report · Confidential`)}</style></head><body>
<div class="toolbar"><span style="flex:1">Product report · choose <b>Save as PDF</b> as the destination in the print dialog</span><button onclick="window.print()">Save as PDF</button></div>
<div class="page">
  <div class="bar-top"><b>Earth Breeze</b><span>Product report · ${esc(day(new Date()))}</span></div>
  <div class="eyebrow">${esc(CAT[p.category] || p.category)}${program ? ` · Program: ${esc(program.name)}${program.current_stage ? ` (${esc(STAGE[program.current_stage] || program.current_stage)})` : ""}` : ""}</div>
  <h1>${esc(title)}</h1>
  <p class="sub">What customers say, how we compare, where the opportunities are, and what to change in the formula.</p>
  <div class="kpis">
    <div class="kpi"><small>Retailer rating</small><b>${k.retailer != null ? `${Number(k.retailer).toFixed(1)}★` : "–"}</b><span>${k.retailerN ? `${Number(k.retailerN).toLocaleString()} ratings on listing pages` : "not researched"}</span></div>
    <div class="kpi"><small>Published reviews</small><b>${star(k.pubAvg)}</b><span>${k.pubN.toLocaleString()} with stars · ${pct(k.pubLow)} at 1–2★</span></div>
    <div class="kpi"><small>All feedback</small><b style="color:${k.unpub ? "#b91c1c" : "inherit"}">${star(k.allAvg)}</b><span>${k.unpub ? `incl. ${k.unpub.toLocaleString()} unpublished · ${pct(k.allLow)} at 1–2★` : "no unpublished reviews"}</span></div>
    <div class="kpi"><small>Support tickets</small><b>${k.tickets.toLocaleString()}</b><span>about this product</span></div>
  </div>
  <h2 id="summary" style="margin-top:4pt">Summary</h2>
  ${ins.summary ? `<div class="summary">${esc(ins.summary)}</div>` : ""}
  ${execBullets.length ? `<ul class="exec">${execBullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
  ${unpubNote}
  <div class="toc">${toc.map(([id, l], i) => `<a href="#${id}">${i + 1}. ${esc(l)}</a>`).join("")}</div>

  <h2 id="customers" class="pb">What customers say<span>read-out ${short(p.analyzed_at)}${ins.based_on ? ` · from ${ins.based_on} of ${ins.stored || "?"} entries in Helm` : ""}</span></h2>
  <div class="two"><div><h3>Complaints</h3>${themes(ins.complaints, "#b91c1c")}</div><div><h3>Praise</h3>${themes(ins.praise, "#15803d")}</div></div>
  ${attrs.length ? `<h3 style="margin-top:14pt">Attribute scores <span class="small">AI judgement of how customers feel, 1–5 (not star ratings)</span></h3>
  <div class="attrs">${attrs.map((a) => `<div class="attr"><div class="ah"><b>${esc(ATTR[a.key] || a.key)}</b><span class="s" style="color:${tone(a.score)}">${Number(a.score).toFixed(1)}<small>/5</small></span></div>
    <div class="bar"><i style="width:${(Number(a.score) / 5) * 100}%;background:${tone(a.score)}"></i></div><p>${a.mention_share != null ? `<em>${Math.round(a.mention_share)}% mention</em>` : ""}${esc(a.evidence)}</p></div>`).join("")}</div>` : ""}
  ${(ins.unmet_needs || []).length ? `<h3 style="margin-top:14pt">Unmet needs</h3><ul>${ins.unmet_needs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
  ${(ins.product_ideas || []).length ? `<h3 style="margin-top:14pt">Product ideas from the read-out</h3><ul>${ins.product_ideas.map((x) => `<li><b>${esc(clip(x.idea, 260))}</b>${x.evidence ? ` <span class="small">${esc(clip(x.evidence, 200))}</span>` : ""}</li>`).join("")}</ul>` : ""}
  ${(ins.language || []).length ? `<h3 style="margin-top:14pt">Customer language <span class="small">for claims and copy</span></h3><div class="chips">${ins.language.map((x) => `<span class="chip">“${esc(x)}”</span>`).join("")}</div>` : ""}

  ${amazonSec}
  ${surveySec}
  ${compSec}
  ${oppSec}
  ${recSec}

  <h2 id="voices">In customers' words<span>a selection</span></h2>
  <table><thead><tr><th>Rating</th><th>Where</th><th>Feedback</th></tr></thead><tbody>
  ${vRows(low, "Published review")}${vRows(unp, "Not published")}${vRows(tix, "Support ticket")}${vRows(high, "Published review")}
  </tbody></table>

  <h2 id="sources">Sources and method</h2>
  <div class="method">
    <p><b>Reviews and feedback:</b> stored in Helm (PLM → Reviews): Bazaarvoice reviews${k.unpub ? `, including ${k.unpub.toLocaleString()} that were rejected or pending in moderation and never published` : ""}, review uploads, Gorgias support tickets classified as product feedback, and quotes found on retailer and review sites.${az ? ` Amazon's own review topics for ASIN ${esc(az.asin)}.` : ""}${survey ? ` The customer survey "${esc(survey.title || "")}" (${survey.completed || 0} completed responses).` : ""}</p>
    <p><b>Read-outs, opportunities and formula recommendations</b> are written by AI from that data. Shares are estimates from a sample; attribute scores are judgements of review language, not star ratings. Support tickets are written when something goes wrong, so they lean negative. Competitor read-outs rest on smaller samples than ours.</p>
    ${(p.listings || []).length ? `<p><b>Listing pages:</b> ${p.listings.map((l) => `${esc(l.retailer || "")}${l.rating ? ` ${l.rating}★` : ""}${l.review_count ? ` (${Number(l.review_count).toLocaleString()})` : ""}`).join(" · ")}</p>` : ""}
    <p>Generated from Helm on ${esc(day(new Date()))}. Confidential: internal and partners under NDA.</p>
  </div>
</div>
<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),500));</script>
</body></html>`;
}

export const categoryReportFile = (cat) => `${CAT[cat] || cat} - Category report - ${new Date().toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]+/g, "-");

// Category report. Two shapes:
//  - we sell here: our range side by side with competitors, opportunities, range formula recs;
//  - new category (none of ours): the competitor landscape, where every competitor falls short,
//    our programs in flight, and a concept formula aimed at those shared gaps.
// `programs` are the programs tied to this category (with optional tasks {done,total,overdue} and why).
export function buildCategoryReportHtml({ category, ours = [], competitors = [], reviews = {}, programs = [], opps, recs, recsAt }) {
  const catLabel = CAT[category] || category;
  const rows = ours.map(({ p, st }) => ({ p, st, k: reportKpis(p, st), m: feedbackMix(st) }));
  const isNew = !rows.length;
  const ready = competitors.filter((c) => c.p.insights);
  const oppList = opps?.opportunities || [];
  const withSurvey = rows.filter((r) => (r.p.surveys || []).length);
  const ids = ours.map((o) => o.p.id);
  const totUnpub = rows.reduce((a, r) => a + r.k.unpub, 0);
  const shorts = shortNames(rows.map((r) => r.p));

  // Where the whole category is weak: each attribute's best competitor score (public evidence).
  const compIds = new Set(ready.map((c) => c.p.id));
  const gaps = (opps?.matrix || []).map((m) => {
    const sc = Object.entries(m.scores || {}).filter(([id, v]) => v != null && compIds.has(id));
    if (!sc.length) return null;
    const [bestId, best] = sc.reduce((a, b) => (b[1] > a[1] ? b : a));
    const avg = sc.reduce((a, [, v]) => a + Number(v), 0) / sc.length;
    return { attr: m.attribute, best: Number(best), leader: ready.find((c) => c.p.id === bestId)?.p, avg, n: sc.length, note: m.note };
  }).filter(Boolean).sort((a, b) => a.best - b.best);
  const gapHtml = isNew && gaps.length ? `<h2 id="gaps">Where every competitor falls short<span>best competitor score per attribute, weakest first</span></h2>
    <div class="keep"><table class="rt"><thead><tr><th>Attribute</th><th>Best competitor</th><th>Best score</th><th>Category average</th><th style="text-align:left;width:40%">Note</th></tr></thead><tbody>
    ${gaps.map((g) => `<tr><td><b>${esc(ATTR[g.attr] || g.attr)}</b></td><td>${esc(g.leader ? clip(nameOf(g.leader), 34) : "–")}</td><td style="color:${tone(g.best)};font-weight:700">${g.best.toFixed(1)}</td><td style="color:${tone(g.avg)}">${g.avg.toFixed(1)} <span class="small">(${g.n})</span></td><td style="text-align:left" class="small">${esc(clip(g.note || "", 180))}</td></tr>`).join("")}
    </tbody></table>
    <p class="small" style="margin-top:6pt">An attribute where even the best competitor scores under about 3.5 is an opening: no one owns it yet. AI scores from review language (1–5), public evidence only.</p></div>` : "";

  const toc = [["summary", "Summary"], !isNew && ["range", "Our range"], programs.length && ["programs", isNew ? "Our programs" : "Programs"], withSurvey.length && ["surveys", "Customer surveys"], ready.length && ["competitors", "Competitors"], gapHtml && ["gaps", "Shared gaps"], oppList.length && ["opportunities", "Opportunities"], recs && ["formula", isNew ? "Concept formula" : "Formula recommendations"], ["voices", "In customers' words"], ["sources", "Sources and method"]].filter(Boolean);
  const exec = [
    ...(recs?.headline ? [`${isNew ? "Concept formula" : "Formula across the range"}: ${clip(recs.headline, 260)}`] : []),
    ...(isNew && gaps.length ? [`Weakest across competitors: ${gaps.slice(0, 3).map((g) => `${ATTR[g.attr] || g.attr} (best ${g.best.toFixed(1)})`).join(", ")}`] : []),
    ...(isNew && programs.length ? [`In flight: ${programs.map((g) => `${g.name} (${STAGE[g.current_stage] || g.current_stage || "no stage"})`).join("; ")}`] : []),
    ...oppList.slice(0, isNew ? 3 : 4).map((o) => `${OPP_TYPE[o.type] || o.type}, ${o.size || ""} impact: ${o.title}`),
  ];
  const progName = (p) => programs.find((x) => x.id === p.program_id)?.name;
  const pubCell = (k, m) => (k.pubN ? `${star(k.pubAvg)} <span class="small">${k.pubN.toLocaleString()}</span>` : m.unrated ? `<span class="small">${m.unrated} unrated</span>` : "–");

  const range = rows.map(({ p, k, m }) => { const ins = p.insights || {}; return `<div class="prod">
    <div class="keep"><h3 class="ph">${esc(nameOf(p))}${progName(p) ? ` <span class="small">· Program: ${esc(progName(p))}</span>` : ""}</h3>
    <div class="kpis"><div class="kpi"><small>Retailer rating</small><b>${k.retailer != null ? `${Number(k.retailer).toFixed(1)}★` : "–"}</b><span>${k.retailerN ? `${Number(k.retailerN).toLocaleString()} ratings` : "not researched"}</span></div>
      <div class="kpi"><small>Published reviews</small><b>${k.pubN ? star(k.pubAvg) : m.unrated ? m.unrated.toLocaleString() : "–"}</b><span>${k.pubN ? `${k.pubN.toLocaleString()} with stars · ${pct(k.pubLow)} at 1–2★${m.unrated ? ` · ${m.unrated} unrated` : ""}` : m.unrated ? "web mentions with no star rating" : "none stored"}</span></div>
      <div class="kpi"><small>All feedback</small><b style="color:${k.unpub ? "#b91c1c" : "inherit"}">${k.allAvg != null ? star(k.allAvg) : m.n.toLocaleString()}</b><span>${k.unpub ? `incl. ${k.unpub.toLocaleString()} unpublished · ${pct(k.allLow)} at 1–2★` : k.allAvg != null ? "no unpublished reviews" : `entries in Helm, none with stars`}</span></div>
      <div class="kpi"><small>Support tickets</small><b>${k.tickets.toLocaleString()}</b><span>${p.analyzed_at ? `read-out ${short(p.analyzed_at)}${ins.based_on ? ` · ${ins.based_on} entries` : ""}` : "not read"}</span></div></div></div>
    ${ins.summary ? `<div class="summary">${esc(ins.summary)}</div>` : '<p class="small">No read-out yet.</p>'}
    ${ins.summary ? `<div class="two"><div><h3>Complaints</h3>${themes(ins.complaints, "#b91c1c", 4)}</div><div><h3>Praise</h3>${themes(ins.praise, "#15803d", 4)}</div></div>` : ""}
    ${(ins.unmet_needs || []).length ? `<h3 style="margin-top:10pt">Unmet needs</h3><ul>${ins.unmet_needs.slice(0, 5).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
    ${p.amazon_insights ? `<h3 style="margin-top:10pt">Amazon topics</h3><p class="small">Lowers the rating: ${(p.amazon_insights.negative || []).slice(0, 4).map((t) => `${esc(t.topic)} ${t.share != null ? pct(t.share) : ""}`).join(" · ") || "–"}. Lifts it: ${(p.amazon_insights.positive || []).slice(0, 4).map((t) => `${esc(t.topic)} ${t.share != null ? pct(t.share) : ""}`).join(" · ") || "–"}.</p>` : ""}
  </div>`; }).join("");

  // Our products' attribute scores side by side (from each read-out).
  const keys = [...new Set(rows.flatMap((r) => (r.p.insights?.attributes || []).map((a) => a.key)))];
  const attrGrid = keys.length && rows.length > 1 ? `<div class="keep"><h3 style="margin-top:16pt">Our range on each attribute <span class="small">AI scores from review language, 1–5</span></h3>
    <table class="mx"><thead><tr><th>Attribute</th>${rows.map((r, i) => `<th title="${esc(nameOf(r.p))}">${esc(clip(shorts[i], 70))}</th>`).join("")}</tr></thead><tbody>
    ${keys.map((key) => `<tr><td><b>${esc(ATTR[key] || key)}</b></td>${rows.map((r) => { const a = (r.p.insights?.attributes || []).find((x) => x.key === key); return `<td class="sc" style="color:${tone(a?.score)}">${a ? Number(a.score).toFixed(1) : "–"}</td>`; }).join("")}</tr>`).join("")}</tbody></table>
    <p class="small" style="margin-top:4pt">A dash means customers didn't mention it${rows.some((r) => r.m.pubRated + r.m.unpub + r.m.cx < 20) ? "; products with only a few entries in Helm show fewer attributes" : ""}.</p></div>` : "";

  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const voiceSet = isNew ? ready.map(({ p }) => p) : rows.map(({ p }) => p);
  const voices = voiceSet.map((p) => { const pool = (reviews[p.id] || []).filter((r) => (r.body || "").trim().length > 30);
    const pickd = isNew
      ? [...pool.filter((r) => r.rating != null && r.rating <= 2).slice(0, 2), ...pool.filter((r) => r.rating == null).slice(0, 1), ...pool.filter((r) => r.rating != null && r.rating >= 4).slice(0, 1)]
      : [...pool.filter((r) => r.rating != null && r.rating <= 2 && !r.moderation).slice(0, 2), ...pool.filter((r) => r.moderation === "rejected" || r.moderation === "pending").slice(0, 2), ...pool.filter((r) => r.source === "cx").slice(0, 2), ...pool.filter((r) => r.rating != null && r.rating >= 4 && !r.moderation).slice(0, 2), ...(pool.some((r) => r.rating != null) ? [] : pool.filter((r) => r.source !== "cx").slice(0, 3))];
    const where = (r) => (r.source === "cx" ? "Support ticket" : r.moderation ? "Not published" : isNew ? hostOf(r.url) || r.source || "Public" : r.rating == null ? "Web mention" : "Published");
    return pickd.map((r) => `<tr><td class="r">${r.rating != null ? `${r.rating}★` : r.source === "cx" ? "Ticket" : "–"}</td><td class="src">${esc(clip(isNew ? nameOf(p) : p.name, 28))}<br><span class="small">${esc(where(r))}</span></td><td>${r.title ? `<b>${esc(clip(r.title, 80))}</b> ` : ""}${esc(clip(r.body, 380))}</td></tr>`).join(""); }).join("");

  const coverTable = isNew
    ? `<table class="rt"><thead><tr><th>Competitor</th><th>Retailer</th><th>Public quotes</th><th>Amazon topics</th><th style="text-align:left;width:34%">Top complaint</th></tr></thead><tbody>
      ${ready.map(({ p, st }) => { const ci = p.insights || {}; const c0 = (ci.complaints || [])[0]; return `<tr><td><b>${esc(nameOf(p))}</b></td><td>${p.published_rating != null ? `${Number(p.published_rating).toFixed(1)}★${p.published_count ? ` <span class="small">${Number(p.published_count).toLocaleString()}</span>` : ""}` : "–"}</td><td>${(st?.n || 0).toLocaleString()}</td><td>${p.amazon_insights ? "Yes" : "–"}</td><td style="text-align:left">${c0 ? `${esc(c0.theme)}${c0.share != null ? ` <span class="small">${Math.round(c0.share)}%</span>` : ""}` : "–"}</td></tr>`; }).join("")}
      </tbody></table>`
    : `<table class="rt"><thead><tr><th>Our product</th><th>Retailer</th><th>Published</th><th>1–2★ published</th><th>All feedback</th><th>1–2★ all</th><th>Unpublished</th><th>Tickets</th><th>NPS</th></tr></thead><tbody>
      ${rows.map(({ p, k, m }) => { const sv = (p.surveys || []).length ? p.surveys[p.surveys.length - 1].headline || {} : {}; return `<tr><td><b>${esc(nameOf(p))}</b></td><td>${k.retailer != null ? `${Number(k.retailer).toFixed(1)}★` : "–"}</td><td>${pubCell(k, m)}</td><td>${pct(k.pubLow)}</td><td style="color:${k.unpub ? "#b91c1c" : "inherit"};font-weight:600">${star(k.allAvg)}</td><td>${pct(k.allLow)}</td><td>${k.unpub ? k.unpub.toLocaleString() : "–"}</td><td>${k.tickets.toLocaleString()}</td><td>${sv.nps ?? "–"}</td></tr>`; }).join("")}
      </tbody></table>
      ${rows.some((r) => !r.k.pubN && r.m.unrated) ? `<p class="small" style="margin-top:4pt">"Unrated" entries are quotes found on the web with no star rating (and, for our products, support tickets), so a product with only those has no star figures. Its read-out still uses them.</p>` : ""}`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(categoryReportFile(category))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${reportCss(`${esc(catLabel)} · Category report · Confidential`)}
.prod{padding-top:4pt}.prod+.prod{margin-top:20pt;padding-top:14pt;border-top:2px solid #16181d}.ph{font-size:14pt;margin:0 0 8pt}.keep{break-inside:avoid}
.rt td,.rt th{text-align:right;font-variant-numeric:tabular-nums}.rt td:first-child,.rt th:first-child{text-align:left}
</style></head><body>
<div class="toolbar"><span style="flex:1">Category report · choose <b>Save as PDF</b> as the destination in the print dialog</span><button onclick="window.print()">Save as PDF</button></div>
<div class="page">
  <div class="bar-top"><b>Earth Breeze</b><span>Category report · ${esc(day(new Date()))}</span></div>
  <div class="eyebrow">Category report · ${isNew ? "a new category for us" : `${rows.length} of our product${rows.length === 1 ? "" : "s"}`} · ${ready.length} competitor${ready.length === 1 ? "" : "s"}${isNew && programs.length ? ` · ${programs.length} program${programs.length === 1 ? "" : "s"} in PLM` : ""}</div>
  <h1>${esc(catLabel)}</h1>
  <p class="sub">${isNew ? "Who leads, where every competitor falls short, the programs we have in flight, and what our formula should do to win." : "How our range is doing, how it compares, where the opportunities are, and what to change in the formulas."}</p>
  ${coverTable}
  <h2 id="summary">Summary</h2>
  ${opps?.summary ? `<div class="summary">${esc(opps.summary)}</div>` : ""}
  ${exec.length ? `<ul class="exec">${exec.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}
  ${totUnpub ? `<p class="note"><b>${totUnpub.toLocaleString()} reviews across our range were rejected or are pending in moderation and were never published.</b> "All feedback" counts them; "Published" is what shoppers see. Read-outs include them as customer feedback.</p>` : ""}
  ${isNew ? `<p class="note">We don't sell in this category yet, so everything here is public evidence about competitors: published reviews, quotes on retailer and review sites, and Amazon's review topics where imported. Brands moderate reviews on their own sites, so Amazon and other retailers carry more weight.</p>` : ""}
  <div class="toc">${toc.map(([id, l], i) => `<a href="#${id}">${i + 1}. ${esc(l)}</a>`).join("")}</div>

  ${isNew ? "" : `<h2 id="range">Our range<span>${rows.length} product${rows.length === 1 ? "" : "s"}</span></h2>
  ${range}
  ${attrGrid}`}
  ${programsHtml(programs, isNew ? "Our programs" : "Programs")}

  ${withSurvey.map((r, i) => surveyHtml(r.p.surveys[r.p.surveys.length - 1], i ? `survey-${i}` : "surveys", `Customer survey: ${nameOf(r.p)}`)).join("")}
  ${compHtml(ready, opps, catLabel, isNew)}
  ${gapHtml}
  ${oppHtml(opps, ids, "Our range")}
  ${recHtml(recs, recsAt, isNew ? "AI concept for a new Earth Breeze product, aimed at gaps competitors share" : "AI, across our range, from customer feedback and linked programs")}

  <h2 id="voices" class="pb">In customers' words<span>${isNew ? "a selection per competitor" : "a selection per product"}</span></h2>
  <table><thead><tr><th>Rating</th><th>Product</th><th>Feedback</th></tr></thead><tbody>${voices || '<tr><td colspan="3" class="small">No quotes stored.</td></tr>'}</tbody></table>

  <h2 id="sources">Sources and method</h2>
  <div class="method">
    ${isNew ? `<p><b>Competitor evidence:</b> stored in Helm (PLM → Reviews → ${esc(catLabel)}): published reviews and quotes found on retailer, review and forum sites, Amazon's review topics where imported, and retailer listing ratings.</p>`
      : `<p><b>Reviews and feedback:</b> stored in Helm (PLM → Reviews → ${esc(catLabel)}): Bazaarvoice reviews${totUnpub ? `, including ${totUnpub.toLocaleString()} rejected or pending in moderation and never published` : ""}, review uploads, Gorgias support tickets classified as product feedback, Amazon's review topics where imported, customer surveys, and quotes found on retailer and review sites.</p>`}
    ${programs.length ? `<p><b>Programs:</b> from PLM, tied to this category by a linked review card or by name. Stage tasks come from each program's plan in Projects.</p>` : ""}
    <p><b>Read-outs, opportunities and formula recommendations</b> are written by AI from that data. Shares are estimates from a sample; attribute scores are judgements of review language, not star ratings.${isNew ? "" : " Support tickets lean negative."} Competitor read-outs rest on smaller samples than ours. Formula levels are starting points for the lab, not finished formulas.</p>
    <p>Generated from Helm on ${esc(day(new Date()))}. Confidential: internal and partners under NDA.</p>
  </div>
</div>
<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),500));</script>
</body></html>`;
}

// Open a tab at once (inside the click, so pop-up blockers allow it), show progress
// while the data loads (formula recommendations can take a couple of minutes), then
// write the report into it.
export function openProductReport(load) {
  const w = window.open("", "_blank");
  if (!w) return { error: "Your browser blocked the report tab. Allow pop-ups for Helm and try again." };
  const status = (msg) => { try { w.document.open(); w.document.write(`<title>Preparing report…</title><p style="font:14px Inter,Arial,sans-serif;padding:24px;color:#444">${esc(msg)}</p>`); w.document.close(); } catch { /* tab closed */ } };
  status("Preparing the report…");
  Promise.resolve(load(status)).then((html) => { w.document.open(); w.document.write(html); w.document.close(); })
    .catch((e) => status(`Couldn't build the report: ${e?.message || e}`));
  return {};
}
