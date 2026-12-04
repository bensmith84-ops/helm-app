// Reviews report: one product's read-out as a print-ready document. Opens in a new
// tab and brings up the print dialog, where "Save as PDF" gives the PDF. Letter
// size, page numbers in the footer, nothing interactive.

const ATTR = { cleaning: "Cleaning", stain_removal: "Stain removal", dissolving: "Dissolving", residue: "Residue", scent: "Scent", skin_sensitivity: "Skin / sensitivity", fabric_care: "Fabric care", ease_of_use: "Ease of use", packaging: "Packaging", value: "Value", eco: "Eco credentials", consistency: "Consistency", subscription_shipping: "Subscription & shipping" };
const SRC = { cx: "Support ticket", bazaarvoice: "Bazaarvoice", amazon: "Amazon", walmart: "Walmart", target: "Target", web: "Web", csv: "Upload", survey: "Survey" };
const CAT = { laundry_sheets: "Laundry sheets", laundry_detergent: "Laundry detergent", dish_tabs: "Dish tabs", stain_remover: "Stain remover", toilet: "Toilet tablets", multi_surface: "Multi-surface", scent_booster: "Scent booster", other: "Other" };

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u || ""; } };
const day = (d) => (d ? new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "");
const scoreTone = (v) => (v == null ? "#8a8f98" : v >= 4.2 ? "#15803d" : v >= 3.4 ? "#1d4ed8" : v >= 2.6 ? "#b45309" : "#b91c1c");
const fileName = (p) => `${p.brand ? p.brand + " " : ""}${p.name} - Reviews report - ${new Date().toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]+/g, "-");

function themeRows(list, color) {
  return (list || []).map((c) => `<div class="theme">
    <div class="th"><b>${esc(c.theme)}</b>${c.share != null ? `<span>${Math.round(c.share)}%</span>` : ""}</div>
    ${c.share != null ? `<div class="bar"><i style="width:${Math.min(100, Math.max(1, c.share))}%;background:${color}"></i></div>` : ""}
    ${(c.quotes || []).slice(0, 2).map((q) => `<div class="q">“${esc(q)}”</div>`).join("")}
  </div>`).join("");
}

export function buildReviewReportHtml({ product: p, stats: st, reviews = [], program }) {
  const ins = p.insights || {};
  const tickets = st?.cx_n || 0; const total = st?.n || 0; const other = Math.max(0, total - tickets);
  const attrs = (ins.attributes || []).slice().sort((a, b) => (b.mention_share || 0) - (a.mention_share || 0));
  const excl = (p.exclude_terms || []).map((x) => String(x).toLowerCase()).filter(Boolean).flatMap((x) => [x, x.replace(/\s+/g, "-")]);
  const keep = (r) => !excl.some((t) => `${r.url || ""} ${r.title || ""} ${r.body || ""}`.toLowerCase().includes(t));
  const pool = reviews.filter(keep).filter((r) => (r.body || "").trim().length > 25);
  const pick = (arr, n) => arr.slice(0, n);
  const low = pick(pool.filter((r) => r.rating != null && r.rating <= 2), 8);
  const high = pick(pool.filter((r) => r.rating != null && r.rating >= 4), 6);
  const tix = pick(pool.filter((r) => r.source === "cx"), 10);
  const webq = pick(pool.filter((r) => r.rating == null && r.source !== "cx"), 8);
  const sample = [...low, ...tix, ...webq, ...high];
  const title = `${p.brand ? p.brand + " " : ""}${p.name}`;
  const ideas = (ins.product_ideas || []).map((x, i) => { const [head, ...rest] = String(x.idea || "").split(/(?<=\.)\s+/); return `<div class="idea"><span class="n">${i + 1}</span><div><b>${esc(head)}</b>${rest.length ? `<p>${esc(rest.join(" "))}</p>` : ""}${x.evidence ? `<div class="ev">${esc(x.evidence)}</div>` : ""}</div></div>`; }).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(fileName(p))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
@page{size:Letter;margin:16mm 15mm 18mm;
  @bottom-left{content:"${esc(title).replace(/"/g, "'")} · Reviews report · Internal";font:8pt Inter,Arial,sans-serif;color:#8a8f98}
  @bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt Inter,Arial,sans-serif;color:#8a8f98}}
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:#16181d;font:9.6pt/1.5 Inter,"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:186mm;margin:0 auto}
.bar-top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #16181d;padding-bottom:6pt;margin-bottom:14pt;font-size:8.5pt;letter-spacing:.08em;text-transform:uppercase;color:#4b5160}
.bar-top b{color:#16181d;letter-spacing:.12em}
h1{font-size:22pt;line-height:1.15;margin:0 0 4pt;letter-spacing:-.01em}
.sub{color:#4b5160;font-size:10pt;margin:0 0 14pt}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8pt;margin-bottom:14pt}
.kpi{border:1px solid #e3e5ea;border-radius:6pt;padding:8pt 10pt}
.kpi small{display:block;font-size:7.5pt;letter-spacing:.08em;text-transform:uppercase;color:#6b7180;font-weight:600}
.kpi b{display:block;font-size:17pt;line-height:1.2;margin:2pt 0}
.kpi span{font-size:8.5pt;color:#4b5160}
.summary{font-size:11pt;line-height:1.6;margin:0 0 16pt;padding:10pt 12pt;background:#f5f6f8;border-left:3pt solid #16181d;border-radius:0 6pt 6pt 0}
h2{font-size:8.5pt;letter-spacing:.1em;text-transform:uppercase;color:#4b5160;margin:18pt 0 8pt;padding-bottom:4pt;border-bottom:1px solid #e3e5ea;break-after:avoid}
h2 span{text-transform:none;letter-spacing:0;font-weight:400;margin-left:6pt;color:#8a8f98}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14pt}
.col h3{font-size:10.5pt;margin:0 0 6pt}
.theme{padding:6pt 0;border-top:1px solid #eef0f3;break-inside:avoid}.theme:first-of-type{border-top:none;padding-top:0}
.th{display:flex;gap:8pt;align-items:baseline}.th b{flex:1;font-weight:600}.th span{font-size:8.5pt;color:#6b7180;font-variant-numeric:tabular-nums}
.bar{height:4pt;background:#eef0f3;border-radius:2pt;overflow:hidden;margin:4pt 0}.bar i{display:block;height:100%;border-radius:2pt}
.q{font-size:8.8pt;color:#4b5160;font-style:italic;border-left:1.5pt solid #d5d8de;padding-left:6pt;margin-top:3pt}
.note{font-size:8.5pt;color:#4b5160;background:#f5f6f8;border-radius:5pt;padding:6pt 9pt;margin:0 0 8pt}
.attrs{display:grid;grid-template-columns:1fr 1fr;gap:6pt 16pt}
.attr{break-inside:avoid;padding-bottom:6pt;border-bottom:1px solid #eef0f3}
.ah{display:flex;align-items:baseline;gap:6pt}.ah b{flex:1;font-weight:600}.ah .s{font-weight:700;font-size:11pt;font-variant-numeric:tabular-nums}.ah .s small{font-size:7.5pt;color:#8a8f98;font-weight:500}
.attr p{margin:3pt 0 0;font-size:8.5pt;color:#4b5160}.attr em{font-style:normal;font-weight:600;color:#6b7180;margin-right:4pt}
ul{margin:0;padding-left:14pt}li{margin-bottom:3pt}
.idea{display:grid;grid-template-columns:16pt 1fr;gap:8pt;margin-bottom:9pt;break-inside:avoid}
.n{width:15pt;height:15pt;border-radius:50%;background:#16181d;color:#fff;font-size:8pt;font-weight:700;display:flex;align-items:center;justify-content:center;margin-top:1pt}
.idea b{display:block;font-size:10pt}.idea p{margin:2pt 0 0;color:#2b2f38}.idea .ev{margin-top:4pt;font-size:8.5pt;color:#6b7180;font-style:italic;border-left:1.5pt solid #d5d8de;padding-left:6pt}
.chips{display:flex;flex-wrap:wrap;gap:4pt}.chip{border:1px solid #d5d8de;border-radius:10pt;padding:1.5pt 7pt;font-size:8.5pt;color:#2b2f38}
table{width:100%;border-collapse:collapse;font-size:8.6pt}
th{text-align:left;font-size:7.5pt;letter-spacing:.06em;text-transform:uppercase;color:#6b7180;font-weight:600;padding:4pt 6pt;border-bottom:1px solid #d5d8de}
td{padding:5pt 6pt;border-bottom:1px solid #eef0f3;vertical-align:top}
tr{break-inside:avoid}
td.src{white-space:nowrap;color:#4b5160;width:90pt}td.r{white-space:nowrap;width:34pt;font-weight:600}
.small{font-size:8pt;color:#6b7180}
.method{font-size:8.3pt;color:#4b5160}
.pb{break-before:page}
.toolbar{position:sticky;top:0;background:#16181d;color:#fff;padding:8px 16px;display:flex;gap:12px;align-items:center;font:13px Inter,Arial,sans-serif;margin:-8px -8px 16px}
.toolbar button{background:#fff;color:#16181d;border:none;border-radius:6px;padding:6px 12px;font:600 13px Inter,Arial,sans-serif;cursor:pointer}
@media screen{body{padding:8px;background:#e9ebef}.page{background:#fff;padding:16mm 15mm;box-shadow:0 2px 14px rgba(0,0,0,.12);margin:0 auto 24px}}
@media print{.toolbar{display:none}}
</style></head><body>
<div class="toolbar"><span style="flex:1">Reviews report · choose <b>Save as PDF</b> in the print dialog</span><button onclick="window.print()">Save as PDF</button></div>
<div class="page">
  <div class="bar-top"><b>Earth Breeze</b><span>Reviews report · ${esc(day(new Date()))}</span></div>
  <h1>${esc(title)}</h1>
  <p class="sub">${[p.is_ours ? "Our product" : "Competitor", CAT[p.category] || p.category, program ? `Program: ${esc(program.name)}` : null].filter(Boolean).join(" · ")}</p>
  <div class="kpis">
    <div class="kpi"><small>Retailer rating</small><b>${p.published_rating != null ? `${Number(p.published_rating).toFixed(1)}★` : "—"}</b><span>${p.published_rating != null ? `${Number(p.published_count || 0).toLocaleString()} ratings on listing pages` : "Not researched"}</span></div>
    <div class="kpi"><small>Feedback in Helm</small><b>${total.toLocaleString()}</b><span>${tickets.toLocaleString()} support tickets · ${other.toLocaleString()} reviews and web quotes</span></div>
    <div class="kpi"><small>Read-out</small><b>${p.analyzed_at ? esc(new Date(p.analyzed_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })) : "—"}</b><span>${ins.based_on ? `From ${ins.based_on} of ${ins.stored || total} entries` : "Not read yet"}</span></div>
  </div>
  ${ins.summary ? `<div class="summary">${esc(ins.summary)}</div>` : ""}

  <div class="two">
    <div class="col"><h2>Complaints</h2>${themeRows(ins.complaints, "#b91c1c") || '<p class="small">None recorded.</p>'}</div>
    <div class="col"><h2>Praise</h2>${themeRows(ins.praise, "#15803d") || '<p class="small">None recorded.</p>'}</div>
  </div>

  ${attrs.length ? `<h2>Attribute scores<span>AI judgement, 1–5</span></h2>
  <p class="note">Not star ratings. Each score is the AI's judgement of how customers feel about that attribute, from the feedback in Helm (5 = clearly delighted). ${tickets > other ? "Most of that feedback is support tickets, which are written when something goes wrong, so scores run below the retailer rating. " : ""}Use them to rank what to fix.</p>
  <div class="attrs">${attrs.map((a) => `<div class="attr"><div class="ah"><b>${esc(ATTR[a.key] || a.key)}</b><span class="s" style="color:${scoreTone(a.score)}">${Number(a.score).toFixed(1)}<small>/5</small></span></div>
    <div class="bar"><i style="width:${(Number(a.score) / 5) * 100}%;background:${scoreTone(a.score)}"></i></div>
    <p>${a.mention_share != null ? `<em>${Math.round(a.mention_share)}% mention</em>` : ""}${esc(a.evidence)}</p></div>`).join("")}</div>` : ""}

  ${(ins.unmet_needs || []).length ? `<h2>Unmet needs</h2><ul>${ins.unmet_needs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
  ${ideas ? `<h2>Product ideas</h2>${ideas}` : ""}
  ${(ins.language || []).length ? `<h2>Customer language<span>for claims and copy</span></h2><div class="chips">${ins.language.map((x) => `<span class="chip">“${esc(x)}”</span>`).join("")}</div>` : ""}

  ${sample.length ? `<h2 class="pb">What customers said<span>a selection: lowest ratings, support tickets, web quotes, then high ratings</span></h2>
  <table><thead><tr><th>Rating</th><th>Source</th><th>Feedback</th></tr></thead><tbody>
  ${sample.map((r) => `<tr><td class="r">${r.rating != null ? `${r.rating}★` : r.source === "cx" ? "Ticket" : "–"}</td><td class="src">${esc(SRC[r.source] || r.source)}${r.url && r.source !== "cx" ? `<br><span class="small">${esc(host(r.url))}</span>` : ""}${r.reviewed_at ? `<br><span class="small">${esc(r.reviewed_at)}</span>` : ""}</td><td>${r.title ? `<b>${esc(r.title)}</b><br>` : ""}${esc(String(r.body || "").slice(0, 420))}</td></tr>`).join("")}
  </tbody></table>` : ""}

  <h2>Sources and method</h2>
  <div class="method">
    ${(p.listings || []).length ? `<p><b>Listing pages:</b> ${(p.listings || []).map((l) => `${esc(l.retailer || host(l.url))}${l.rating ? ` (${l.rating}★${l.review_count ? `, ${Number(l.review_count).toLocaleString()}` : ""})` : ""}`).join(" · ")}</p>` : ""}
    <p>Feedback comes from Helm: support tickets classified as product feedback, reviews from uploads and Bazaarvoice, and short quotes found on retailer and review sites. The read-out is written by AI from a sample of that feedback (lowest ratings and tickets first); shares are estimates.${(p.exclude_terms || []).length ? ` Left out: ${esc(p.exclude_terms.join(", "))}.` : ""}</p>
  </div>
</div>
<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),400));</script>
</body></html>`;
}

// Open the report in a new tab. Call from a click handler: the tab opens at once
// (so popup blockers allow it) and fills when the data is ready.
export function openReviewReport(load) {
  const w = window.open("", "_blank");
  if (!w) return { error: "Your browser blocked the report tab. Allow pop-ups for Helm and try again." };
  w.document.write('<p style="font:14px Inter,Arial,sans-serif;padding:24px;color:#555">Preparing the report…</p>');
  Promise.resolve(load()).then((html) => { w.document.open(); w.document.write(html); w.document.close(); })
    .catch((e) => { w.document.body.innerHTML = `<p style="font:14px Arial;padding:24px;color:#b91c1c">Couldn't build the report: ${esc(e?.message || e)}</p>`; });
  return {};
}
