// Program brief: a share-out of a PLM program for the whole team — what we're going
// to do and why, how we win, the plan by stage, who owns what, what's next, risks
// and asks. The narrative is AI-written from the program's data (plm-work "brief");
// the facts, plan and team come straight from Helm. Opens in a new tab to save as PDF.
const STAGES = [["ideation", "Ideation"], ["concept", "Concept"], ["feasibility", "Feasibility"], ["development", "Development"], ["optimization", "Optimization"], ["validation", "Validation"], ["scale_up", "Scale-up"], ["regulatory", "Regulatory"], ["launch_ready", "Launch ready"], ["launched", "Launched"]];
const STAGE_LABEL = Object.fromEntries(STAGES);
const ROLES = { product: "Product lead", formulation: "Formulation / R&D", sourcing: "Sourcing & supply", quality: "Quality", regulatory: "Regulatory & claims", packaging: "Packaging & design", marketing: "Marketing", finance: "Finance", ops: "Operations & fulfilment", ecommerce: "E-commerce & Amazon", cx: "Customer Delight" };

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const cap = (s) => String(s || "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const ymd = (d) => (d ? String(d).slice(0, 10) : "");
const fmt = (d, o = { month: "short", day: "numeric", year: "numeric" }) => (d ? new Date(ymd(d) + "T00:00:00").toLocaleDateString("en-US", o) : "");
const long = (d) => new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
const clip = (s, n) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, "") + "…" : t; };
const isDone = (t) => t.status === "done" || t.status === "cancelled";
const pname = (p) => p?.display_name || p?.email || "";

export const programBriefFile = (p) => `${p.name} - Program brief - ${new Date().toISOString().slice(0, 10)}`.replace(/[\\/:*?"<>|]+/g, "-");

// A task's stage: its section (named for a stage) or the stage it was created for.
function stageOf(t, sections) {
  const sec = sections.find((s) => s.id === t.section_id);
  const nm = sec && String(sec.name).trim().toLowerCase();
  const hit = nm && STAGES.find(([k, l]) => l.toLowerCase() === nm || k.replace(/_/g, " ") === nm.replace(/-/g, " "));
  return hit?.[0] || t.metadata?.plm_stage || null;
}

export function buildProgramBriefHtml({ program: p, brief, briefAt, tasks = [], sections = [], people = {}, owners = {}, formula, claims = [], sourcing = [], rfps = [], tests = [], issues = [], cards = [], opps = [] }) {
  const b = brief || {}; const today = ymd(new Date().toISOString());
  const si = STAGES.findIndex(([k]) => k === p.current_stage);
  const live = tasks.filter((t) => t.status !== "cancelled");
  const doneN = live.filter(isDone).length; const overdue = live.filter((t) => !isDone(t) && t.due_date && ymd(t.due_date) < today);
  const launchPassed = p.target_launch_date && ymd(p.target_launch_date) < today && p.current_stage !== "launched";
  const days = p.target_launch_date ? Math.round((new Date(ymd(p.target_launch_date)) - new Date(today)) / 864e5) : null;

  // The plan by stage: tasks done, the stage's last due date as its milestone.
  const plan = STAGES.slice(0, 9).map(([k, l], i) => {
    const ts = live.filter((t) => stageOf(t, sections) === k);
    const dues = ts.map((t) => ymd(t.due_date)).filter(Boolean).sort();
    return { k, l, i, total: ts.length, done: ts.filter(isDone).length, late: ts.filter((t) => !isDone(t) && t.due_date && ymd(t.due_date) < today).length, by: dues[dues.length - 1] || null };
  });
  const upcoming = live.filter((t) => !isDone(t)).sort((a, c) => String(ymd(a.due_date) || "9999").localeCompare(String(ymd(c.due_date) || "9999"))).slice(0, 10);

  // Who's involved: role owners first, then anyone with open tasks.
  const roleRows = Object.entries(owners).filter(([, uid]) => people[uid]).map(([role, uid]) => {
    const mine = live.filter((t) => t.assignee_id === uid && !isDone(t));
    return { who: pname(people[uid]), role: ROLES[role] || cap(role), open: mine.length };
  });
  const named = new Set(Object.values(owners));
  const others = [...new Set(live.filter((t) => !isDone(t) && t.assignee_id && !named.has(t.assignee_id)).map((t) => t.assignee_id))].filter((id) => people[id])
    .map((id) => ({ who: pname(people[id]), role: [...new Set(live.filter((t) => t.assignee_id === id && t.metadata?.plm_role).map((t) => ROLES[t.metadata.plm_role] || cap(t.metadata.plm_role)))].join(", ") || "Task owner", open: live.filter((t) => t.assignee_id === id && !isDone(t)).length }));
  const team = [...roleRows.filter((r) => r.open || live.length === 0), ...others, ...roleRows.filter((r) => !r.open && live.length)].slice(0, 14);

  const openIssues = issues.filter((i) => !["resolved", "closed"].includes(i.status));
  const fails = tests.filter((x) => x.status === "fail"); const passes = tests.filter((x) => x.status === "pass");
  const desired = (p.desired_claims || []).map((c) => (typeof c === "string" ? c : c?.claim || c?.text)).filter(Boolean);
  const claimRows = claims.length ? claims.map((c) => ({ claim: c.claim_text, status: c.status })) : desired.map((c) => ({ claim: c, status: "wanted" }));
  const cms = sourcing.filter((s) => s.supplier_name || s.name);

  const facts = [
    ["Stage", STAGE_LABEL[p.current_stage] || cap(p.current_stage) || "–", si >= 0 ? `<div class="stg">${STAGES.slice(0, 9).map((_, j) => `<i class="${j < si ? "on" : j === si ? "cur" : ""}"></i>`).join("")}</div>` : ""],
    ["Target launch", p.target_launch_date ? fmt(p.target_launch_date) : "Not set", p.target_launch_date ? (launchPassed ? '<span class="bad">date has passed</span>' : `${days} days away`) : "to be agreed"],
    ["Plan", live.length ? `${doneN} of ${live.length}` : "No plan yet", live.length ? `tasks done${overdue.length ? ` · <span class="bad">${overdue.length} overdue</span>` : ""}` : "add it in Tasks"],
    ["Priority", cap(p.priority || "medium"), [p.program_type && cap(p.program_type), (p.target_markets_v2 || []).join(", ")].filter(Boolean).join(" · ") || "&nbsp;"],
  ];
  const list = (xs) => `<ul>${xs.map((x) => `<li>${x}</li>`).join("")}</ul>`;
  const toc = [["overview", "What and why"], (b.how_we_win || []).length && ["win", "How we win"], ["plan", "The plan"], ["next", "What's next"], team.length && ["team", "Who's involved"], ["product", "Where the product is"], cards.length && ["customers", "What customers tell us"], ((b.risks || []).length || openIssues.length) && ["risks", "Risks"], ((b.asks || []).length || (b.open_questions || []).length) && ["asks", "Asks and open questions"]].filter(Boolean);

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(programBriefFile(p))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
@page{size:Letter;margin:16mm 15mm 18mm;
  @bottom-left{content:"${esc(p.name).replace(/"/g, "'")} · Program brief · Internal";font:8pt Inter,Arial,sans-serif;color:#8a8f98}
  @bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt Inter,Arial,sans-serif;color:#8a8f98}}
*{box-sizing:border-box}
html,body{margin:0;background:#fff;color:#16181d;font:9.8pt/1.55 Inter,"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:186mm;margin:0 auto}
.bar-top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #16181d;padding-bottom:6pt;margin-bottom:16pt;font-size:8.5pt;letter-spacing:.08em;text-transform:uppercase;color:#4b5160}
.bar-top b{color:#16181d;letter-spacing:.12em}
.eyebrow{font-size:8.5pt;letter-spacing:.1em;text-transform:uppercase;color:#0f766e;font-weight:700;margin-bottom:4pt}
h1{font-size:27pt;line-height:1.08;margin:0 0 8pt;letter-spacing:-.015em;text-wrap:balance}
.headline{font-size:13pt;line-height:1.45;margin:0 0 14pt;color:#2b2f38;text-wrap:pretty}
.facts{display:grid;grid-template-columns:repeat(4,1fr);gap:8pt;margin-bottom:16pt}
.fact{border:1px solid #e3e5ea;border-radius:6pt;padding:8pt 10pt;break-inside:avoid}
.fact small{display:block;font-size:7.3pt;letter-spacing:.08em;text-transform:uppercase;color:#6b7180;font-weight:600}
.fact b{display:block;font-size:14pt;line-height:1.25;margin:2pt 0}.fact span{font-size:8.3pt;color:#4b5160}
.bad{color:#b91c1c;font-weight:600}
.stg{display:flex;gap:2pt;margin-top:4pt}.stg i{flex:1;height:4pt;background:#e3e5ea;border-radius:1pt}.stg i.on{background:#0f766e}.stg i.cur{background:#16181d}
.three{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14pt}.two{display:grid;grid-template-columns:1fr 1fr;gap:16pt}
.box h3{font-size:8pt;letter-spacing:.08em;text-transform:uppercase;color:#0f766e;margin:0 0 4pt}.box p{margin:0}
h2{font-size:13pt;margin:20pt 0 8pt;padding-bottom:5pt;border-bottom:1.5px solid #16181d;break-after:avoid}
h2 span{font-size:8.5pt;font-weight:400;margin-left:8pt;color:#8a8f98}
h3{font-size:10.5pt;margin:0 0 6pt;break-after:avoid}
.lead{font-size:10.5pt;line-height:1.6;margin:0 0 10pt}
.win{display:grid;grid-template-columns:16pt 1fr;gap:6pt;padding:7pt 0;border-top:1px solid #eef0f3;break-inside:avoid}.win:first-of-type{border-top:none}
.n{width:16pt;height:16pt;border-radius:50%;background:#0f766e;color:#fff;font-size:8pt;font-weight:700;display:flex;align-items:center;justify-content:center;margin-top:1pt}
.ev{font-size:8.6pt;color:#4b5160;margin-top:2pt}
ul{margin:0;padding-left:14pt}li{margin-bottom:3pt}
table{width:100%;border-collapse:collapse;font-size:8.7pt}
th{text-align:left;font-size:7.3pt;letter-spacing:.06em;text-transform:uppercase;color:#6b7180;font-weight:600;padding:4pt 6pt;border-bottom:1px solid #c9ccd3;vertical-align:bottom}
td{padding:5pt 6pt;border-bottom:1px solid #eef0f3;vertical-align:top}tr{break-inside:avoid}
tr.cur td{background:#f0f7f6}tr.launch td{border-top:1.5px solid #16181d;border-bottom:1.5px solid #16181d}tr.cur td:first-child{box-shadow:inset 3pt 0 0 #0f766e}
.prog{display:inline-block;width:52pt;height:4pt;background:#eef0f3;border-radius:2pt;vertical-align:middle;margin-right:6pt;overflow:hidden}.prog i{display:block;height:100%;background:#0f766e}
.small{font-size:8pt;color:#6b7180}
.pill{display:inline-block;border:1px solid #d5d8de;border-radius:9pt;padding:0 6pt;font-size:7.8pt;color:#4b5160;white-space:nowrap}
.pill.good{border-color:#15803d;color:#15803d}.pill.bad{border-color:#b91c1c;color:#b91c1c}
.card{border:1px solid #e3e5ea;border-radius:6pt;padding:8pt 10pt;margin-bottom:8pt;break-inside:avoid}.card b{display:block;margin-bottom:2pt}
.note{font-size:8.6pt;color:#2b2f38;background:#fdf6e7;border:1px solid #f1e1b8;border-radius:5pt;padding:7pt 10pt;margin:0 0 10pt}
.toc{display:flex;flex-wrap:wrap;gap:4pt 14pt;font-size:8.5pt;color:#4b5160;margin:14pt 0 0;padding-top:8pt;border-top:1px solid #e3e5ea}.toc a{color:#4b5160;text-decoration:none}
.keep{break-inside:avoid}[contenteditable]:focus{outline:none}
.toolbar{position:sticky;top:0;background:#16181d;color:#fff;padding:8px 16px;display:flex;gap:12px;align-items:center;font:13px Inter,Arial,sans-serif;margin:-8px -8px 16px;z-index:2}
.toolbar button{background:#fff;color:#16181d;border:none;border-radius:6px;padding:6px 12px;font:600 13px Inter,Arial,sans-serif;cursor:pointer}
@media screen{body{padding:8px;background:#e9ebef}.page{background:#fff;padding:16mm 15mm;box-shadow:0 2px 14px rgba(0,0,0,.12);margin:0 auto 24px}}
@media print{.toolbar{display:none}a{color:inherit}}
</style></head><body>
<div class="toolbar"><span style="flex:1">Program brief · click any text to tweak it before saving (lasting edits go in Helm's brief editor) · choose <b>Save as PDF</b> in the print dialog</span><button onclick="window.print()">Save as PDF</button></div>
<div class="page" contenteditable="true" spellcheck="false">
  <div class="bar-top"><b>${esc(p.brand || "Earth Breeze")}</b><span>Program brief · ${esc(long(new Date()))}</span></div>
  <div class="eyebrow">New program${p.category ? ` · ${esc(cap(p.category))}` : ""}${p.code ? ` · ${esc(p.code)}` : ""}</div>
  <h1>${esc(p.name)}</h1>
  ${b.headline ? `<p class="headline">${esc(b.headline)}</p>` : p.description ? `<p class="headline">${esc(clip(p.description, 320))}</p>` : ""}
  <div class="facts">${facts.map(([l, v, sub]) => `<div class="fact"><small>${l}</small><b>${esc(v)}</b><span>${sub}</span></div>`).join("")}</div>

  <h2 id="overview">What and why</h2>
  <div class="three">
    <div class="box"><h3>What we're making</h3><p>${esc(b.what || p.description || "Not written yet.")}</p></div>
    <div class="box"><h3>Why now</h3><p>${esc(b.why || "Not written yet.")}</p></div>
    <div class="box"><h3>Who it's for</h3><p>${esc(b.who_for || p.target_customer || "To be defined.")}</p></div>
  </div>
  ${(b.success || []).length ? `<h3 style="margin-top:14pt">What success looks like</h3>${list(b.success.map(esc))}` : ""}
  <div class="toc">${toc.map(([id, l], i) => `<a href="#${id}">${i + 1}. ${esc(l)}</a>`).join("")}</div>

  ${(b.how_we_win || []).length ? `<h2 id="win">How we win</h2>${b.how_we_win.map((w, i) => `<div class="win"><span class="n">${i + 1}</span><div><b>${esc(w.point)}</b>${w.evidence ? `<div class="ev">${esc(w.evidence)}</div>` : ""}</div></div>`).join("")}` : ""}

  <h2 id="plan">The plan<span>${live.length ? `stage checklist in Projects · ${doneN}/${live.length} done` : "no stage checklist yet"}</span></h2>
  ${b.plan_summary ? `<p class="lead">${esc(b.plan_summary)}</p>` : ""}
  ${live.length ? `${(() => {
    const L = p.target_launch_date ? ymd(p.target_launch_date) : null;
    const rows = plan.filter((s) => s.total || s.i === si);
    const after = L ? rows.filter((s) => s.by && s.by >= L && s.done < s.total) : [];
    const row = (s) => `<tr class="${s.i === si ? "cur" : ""}"><td><b>${esc(s.l)}</b></td><td><span class="prog"><i style="width:${s.total ? Math.round((s.done / s.total) * 100) : 0}%"></i></span>${s.done}/${s.total}${s.late ? ` <span class="bad small">${s.late} late</span>` : ""}</td><td class="${after.includes(s) ? "bad" : ""}">${s.by ? esc(fmt(s.by)) : "–"}</td><td>${after.includes(s) ? '<span class="pill bad">After launch</span>' : s.i < si ? '<span class="pill good">Passed gate</span>' : s.i === si ? '<span class="pill">Current</span>' : s.total && s.done === s.total ? '<span class="pill good">Done early</span>' : '<span class="small">Upcoming</span>'}</td></tr>`;
    const launchRow = L ? `<tr class="launch"><td><b>Launch</b></td><td></td><td><b>${esc(fmt(L))}</b></td><td>${launchPassed ? '<span class="pill bad">Date passed</span>' : after.length ? '<span class="pill bad">Before the plan ends</span>' : '<span class="small">Target</span>'}</td></tr>` : "";
    const cut = L ? rows.findIndex((s) => s.by && s.by >= L) : -1;
    const body = cut < 0 ? rows.map(row).join("") + launchRow : rows.slice(0, cut).map(row).join("") + launchRow + rows.slice(cut).map(row).join("");
    return (after.length ? `<p class="note"><b>The plan doesn't fit the launch date.</b> ${after.length} stage${after.length === 1 ? "" : "s"} (${after.map((s) => esc(s.l)).join(", ")}) finish${after.length === 1 ? "es" : ""} on or after the ${esc(fmt(L))} launch. Fit the plan before launch or move the launch date in the program's Tasks tab.</p>` : "") + `<table><thead><tr><th style="width:22%">Stage</th><th style="width:30%">Progress</th><th>Finish by</th><th>Status</th></tr></thead><tbody>${body}`;
  })()}
  </tbody></table>` : `<p class="note">This program has no stage checklist yet. Open its Tasks tab to create the plan, then export the brief again.</p>`}

  <h2 id="next">What's next</h2>
  ${(b.next_steps || []).length ? `<table><thead><tr><th style="width:55%">Next step</th><th>Owner</th><th>By</th></tr></thead><tbody>${b.next_steps.map((x) => `<tr><td><b>${esc(x.step)}</b></td><td>${esc(x.owner_role || "")}</td><td>${esc(x.by || "")}</td></tr>`).join("")}</tbody></table>` : ""}
  ${upcoming.length ? `<h3 style="margin-top:14pt">Coming up in the plan <span class="small">open tasks, soonest first</span></h3>
  <table><thead><tr><th style="width:50%">Task</th><th>Stage</th><th>Owner</th><th>Due</th></tr></thead><tbody>${upcoming.map((t) => { const late = t.due_date && ymd(t.due_date) < today; return `<tr><td>${esc(t.title)}</td><td>${esc(STAGE_LABEL[stageOf(t, sections)] || "–")}</td><td>${esc(pname(people[t.assignee_id]) || (t.metadata?.plm_role ? ROLES[t.metadata.plm_role] || cap(t.metadata.plm_role) : "Unassigned"))}</td><td class="${late ? "bad" : ""}">${t.due_date ? esc(fmt(t.due_date, { month: "short", day: "numeric" })) : "–"}</td></tr>`; }).join("")}</tbody></table>` : ""}

  ${team.length ? `<h2 id="team">Who's involved</h2><table><thead><tr><th style="width:34%">Person</th><th>Role on this program</th><th>Open tasks</th></tr></thead><tbody>${team.map((r) => `<tr><td><b>${esc(r.who)}</b></td><td>${esc(r.role)}</td><td>${r.open || "–"}</td></tr>`).join("")}</tbody></table>` : ""}

  <h2 id="product">Where the product is</h2>
  <div class="two">
    <div class="keep"><h3>Formula</h3>${formula ? `<p><b>${esc(formula.name || "Current formula")}</b>${formula.version ? ` v${esc(formula.version)}` : ""} <span class="pill">${esc(cap(formula.status || "draft"))}</span></p><p class="small">${formula.items ? `${formula.items} ingredients on file. ` : ""}${tests.length ? `${passes.length} test${passes.length === 1 ? "" : "s"} passed${fails.length ? `, <span class="bad">${fails.length} failed</span>` : ""}${tests.length - passes.length - fails.length > 0 ? `, ${tests.length - passes.length - fails.length} pending` : ""}.` : "No test results yet."}</p>` : '<p class="small">No formula on file yet.</p>'}</div>
    <div class="keep"><h3>Making it</h3>${cms.length ? list(cms.slice(0, 6).map((s) => `${esc(s.supplier_name || s.name)} <span class="pill">${esc(cap(s.status || "added"))}</span>${s.sourcing_type ? ` <span class="small">${esc(cap(s.sourcing_type))}</span>` : ""}`)) : '<p class="small">No suppliers or manufacturers tracked yet.</p>'}${rfps.length ? `<p class="small" style="margin-top:4pt">${rfps.length} RFP${rfps.length === 1 ? "" : "s"}: ${rfps.map((r) => `${esc(r.name)} (${esc(cap(r.status || "draft"))})`).join(", ")}</p>` : ""}</div>
  </div>
  ${claimRows.length ? `<h3 style="margin-top:14pt">Claims we want to make</h3><table><thead><tr><th style="width:75%">Claim</th><th>Status</th></tr></thead><tbody>${claimRows.slice(0, 10).map((c) => `<tr><td>“${esc(c.claim)}”</td><td><span class="pill ${["substantiated", "approved", "active"].includes(c.status) ? "good" : ""}">${esc(cap(c.status || "draft"))}</span></td></tr>`).join("")}</tbody></table>` : ""}

  ${cards.length ? `<h2 id="customers">What customers tell us<span>review read-outs linked to this program</span></h2>
  ${cards.slice(0, 5).map((c) => `<div class="card"><b>${esc([c.brand, c.name].filter(Boolean).join(" "))}${c.is_ours ? ' <span class="pill">Ours</span>' : ""}${c.published_rating ? ` <span class="small">${Number(c.published_rating).toFixed(1)}★</span>` : ""}</b>${esc(clip(c.insights?.summary, 420))}${(c.insights?.unmet_needs || []).length ? `<div class="ev"><b style="display:inline">Unmet needs:</b> ${esc(c.insights.unmet_needs.slice(0, 3).join("; "))}</div>` : ""}</div>`).join("")}
  ${opps.length ? `<h3 style="margin-top:10pt">Opportunities sent to this program</h3>${list(opps.slice(0, 5).map((o) => `<b>${esc(o.title)}</b> <span class="small">${esc(clip(o.result?.insight, 220))}</span>`))}` : ""}` : ""}

  ${(b.risks || []).length || openIssues.length ? `<h2 id="risks">Risks</h2>
  ${(b.risks || []).length ? `<table><thead><tr><th style="width:45%">Risk</th><th>How we handle it</th></tr></thead><tbody>${b.risks.map((r) => `<tr><td><b>${esc(r.risk)}</b></td><td>${esc(r.mitigation || "")}</td></tr>`).join("")}</tbody></table>` : ""}
  ${openIssues.length ? `<h3 style="margin-top:12pt">Open issues</h3>${list(openIssues.slice(0, 8).map((i) => `${esc(i.title)} <span class="pill ${["critical", "high"].includes(i.severity) ? "bad" : ""}">${esc(i.severity || "open")}</span>`))}` : ""}` : ""}

  ${(b.asks || []).length || (b.open_questions || []).length ? `<h2 id="asks">Asks and open questions</h2><div class="two">
    ${(b.asks || []).length ? `<div><h3>What we need from the team</h3>${list(b.asks.map(esc))}</div>` : "<div></div>"}
    ${(b.open_questions || []).length ? `<div><h3>Still to decide</h3>${list(b.open_questions.map(esc))}</div>` : ""}</div>` : ""}

  <p class="small" style="margin-top:22pt;border-top:1px solid #e3e5ea;padding-top:8pt">Generated from Helm (PLM → ${esc(p.name)}) on ${esc(long(new Date()))}. The facts, plan, people and product status come from Helm; the summary, how we win, next steps, risks and asks were written by AI from the program's data${briefAt ? ` on ${esc(fmt(briefAt))}` : ""} and should be checked by the program lead. Internal.</p>
</div>
</body></html>`;
}
