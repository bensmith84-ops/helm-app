"use client";
// PLM copilot: you decide, agents do the work.
//  - gateChecklist(): what the current stage needs, ticked from Helm data.
//  - CopilotPanel: briefing, next moves (planned by the AI from the program's data),
//    "Needs you" (finished agent runs and questions) and agents that are working.
//  - GuidedFlow: brief (pre-filled, asks only what's missing) → agent run → review.
//  - IntakeModal: describe a product, the AI drafts the brief and starts first moves.
//  - CopilotBriefing: the portfolio view on the PLM home page.
// Runs are saved server-side in plm_agent_runs, so they survive closing a dialog or a reload.
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callCopilot, askAdvisor, callWork } from "../lib/rdAdvisor";
import { Icon, Chip, Modal } from "./work/ui";

const STAGES = ["ideation", "concept", "feasibility", "development", "optimization", "validation", "scale_up", "regulatory", "launch_ready", "launched"];
const STAGE_LABEL = { ideation: "Ideation", concept: "Concept", feasibility: "Feasibility", development: "Development", optimization: "Optimization", validation: "Validation", scale_up: "Scale-Up", regulatory: "Regulatory", launch_ready: "Launch Ready", launched: "Launched" };
const today = () => new Date().toISOString().slice(0, 10);
const ago = (d) => { if (!d) return ""; const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
const elapsed = (d) => { const s = Math.max(0, Math.round((Date.now() - new Date(d)) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const STALE_MS = 20 * 60 * 1000;
export const HOME_NODES = "Hebron, KY (CVG) and Medford, OR";

// ───────── in-flight requests (so a closed dialog doesn't lose its result) ─────────
const listeners = new Set();
const inflight = new Map(); // key -> { kind, program_id, started }
const notify = () => listeners.forEach((f) => f());
export function startRun(body) {
  const key = Math.random().toString(36).slice(2);
  inflight.set(key, { kind: body.kind || body.action, program_id: body.program_id, started: new Date().toISOString() });
  notify();
  const p = callCopilot(body).finally(() => { inflight.delete(key); notify(); });
  return p;
}
function useRunsTick() { const [, set] = useState(0); useEffect(() => { const f = () => set((x) => x + 1); listeners.add(f); return () => listeners.delete(f); }, []); }

// ───────── the gate checklist, from data ─────────
// `from`: index of the stage whose exit needs the item.
export function gateChecklist(program, d, formula) {
  const cur = Math.max(0, STAGES.indexOf(program.current_stage));
  const fa = formula?.analysis;
  const unitCost = fa?.cost?.raw_material_cost_per_unit;
  const ceiling = program.target_unit_price && program.target_gross_margin_pct ? Number(program.target_unit_price) * (1 - Number(program.target_gross_margin_pct) / 100) : null;
  const cms = d.sourcing.filter((s) => s.sourcing_type === "contract_manufacturer");
  const goodCm = cms.filter((s) => ["approved", "qualified", "preferred", "selected", "active"].includes(s.status));
  const openCrit = d.issues.filter((i) => !["resolved", "closed"].includes(i.status) && ["critical", "high"].includes(i.severity));
  const subs = d.claims.filter((c) => ["substantiated", "approved", "active"].includes(c.status));
  const launchOk = program.current_stage === "launched" || (program.target_launch_date && String(program.target_launch_date).slice(0, 10) >= today());
  const all = [
    { key: "brief", from: 0, label: "Brief and desired claims recorded", ok: !!(program.description && (program.desired_claims || []).length), source: `${(program.desired_claims || []).length} desired claims${program.description ? "" : ", no description"}`, fix: { kind: "edit_brief", label: "Add" } },
    { key: "markets", from: 0, label: "Target markets set", ok: (program.target_markets_v2 || []).length > 0, source: (program.target_markets_v2 || []).join(", ") || "Not set", fix: { kind: "edit_brief", label: "Set" } },
    { key: "launch", from: 0, label: "Target launch date ahead", ok: !!launchOk, source: program.target_launch_date ? `Target ${String(program.target_launch_date).slice(0, 10)}${launchOk ? "" : ", passed"}` : "No date", fix: { kind: "set_launch_date", label: program.target_launch_date ? "Re-plan" : "Set" } },
    { key: "price", from: 1, label: "Target price and margin set", ok: !!(program.target_unit_price && program.target_gross_margin_pct), source: [program.target_unit_price ? `$${program.target_unit_price}` : "no price", program.target_gross_margin_pct ? `${program.target_gross_margin_pct}% GM` : "no GM target"].join(" · "), fix: { kind: "set_price", label: "Set" } },
    { key: "claims", from: 1, label: "Claims set up to substantiate", ok: d.claims.length > 0, source: `${d.claims.length} claims recorded`, fix: { kind: "setup_claims", label: "Set up" } },
    { key: "project", from: 1, label: "Linked project with owners", ok: d.projects.length > 0, source: `${d.projects.length} linked`, fix: { kind: "link_project", label: "Link" } },
    { key: "formula", from: 2, label: "Formula drafted", ok: d.forms.length > 0 && !!formula?.items?.length, source: d.forms.length ? `${d.forms.length} formula${d.forms.length > 1 ? "s" : ""}${formula?.items?.length ? "" : ", no ingredients"}` : "None", fix: { kind: "draft_formula", label: "Draft" } },
    { key: "cm", from: 2, label: "Contract manufacturer shortlisted", ok: cms.length > 0, source: `${cms.length} tracked`, fix: { kind: "source_cm", label: "Find" } },
    { key: "priced", from: 3, label: "Raw materials priced", ok: fa ? fa.cost.complete : null, source: fa ? (fa.cost.complete ? "All priced" : `${fa.cost.missing_prices.length} without a price`) : "Needs a formula", fix: { kind: "source_rm", label: "Source" } },
    { key: "cost", from: 3, label: "Raw-material cost under the target", ok: unitCost != null && ceiling != null ? unitCost <= ceiling : null, source: unitCost != null && ceiling != null ? `$${unitCost.toFixed(2)} vs $${ceiling.toFixed(2)} ceiling` : "Needs prices, unit weight and targets", fix: { kind: "set_price", label: "Check" } },
    { key: "doe", from: 3, label: "Experiment plan recorded", ok: d.exps.length > 0, source: `${d.exps.length} experiments`, fix: { kind: "design_experiment", label: "Design" } },
    { key: "cmok", from: 4, label: "Manufacturer approved", ok: goodCm.length > 0, source: `${goodCm.length} approved`, fix: { kind: "source_cm", label: "Review" } },
    { key: "tests", from: 4, label: "Stability and performance tests passed", ok: d.tests.some((t) => /pass/i.test(t.status || "")), source: `${d.tests.length} results`, fix: { kind: "go_claims", label: "Open" } },
    { key: "subs", from: 5, label: "Claims substantiated", ok: d.claims.length > 0 && subs.length === d.claims.length, source: `${subs.length} of ${d.claims.length}`, fix: { kind: "claims_review", label: "Review" } },
    { key: "issues", from: 0, label: "No open critical or high issues", ok: openCrit.length === 0, source: `${openCrit.length} open`, fix: { kind: "go_launch", label: "Open" } },
  ];
  const items = all.filter((x) => x.from <= cur && program.current_stage !== "launched");
  const scored = items.filter((x) => x.ok !== null);
  return { stage: program.current_stage, next: STAGES[cur + 1] || null, items, done: scored.filter((x) => x.ok).length, total: scored.length };
}
const CHECK_MOVE = {
  draft_formula: { title: "Draft a starting formula", why: "No formula with ingredients yet.", cta: "Draft formula" },
  source_cm: { title: "Find a contract manufacturer", why: "No manufacturer tracked for this program.", cta: "Start sourcing" },
  source_rm: { title: "Source raw materials", why: "Some formula ingredients have no price or supplier.", cta: "Source" },
  set_launch_date: { title: "Re-plan the launch date", why: "The target launch date is missing or has passed.", cta: "Set date" },
  setup_claims: { title: "Set up the claims to prove", why: "No claims recorded yet.", cta: "Set up claims" },
  set_price: { title: "Set the price and margin target", why: "Price or GM target is missing.", cta: "Open pricing" },
  design_experiment: { title: "Design the first experiment", why: "No experiment plan recorded.", cta: "Design DOE" },
  link_project: { title: "Link a project with owners", why: "No project is linked, so nobody owns the tasks.", cta: "Link project" },
  claims_review: { title: "Review the claims", why: "Not all claims are substantiated.", cta: "Review" },
  edit_brief: { title: "Complete the brief", why: "Description, claims or markets are missing.", cta: "Open" },
};
function fallbackMoves(check) {
  const seen = new Set();
  return check.items.filter((x) => x.ok === false && CHECK_MOVE[x.fix.kind]).filter((x) => !seen.has(x.fix.kind) && seen.add(x.fix.kind)).slice(0, 6).map((x) => ({ kind: x.fix.kind, priority: "blocker", effort: "", ...CHECK_MOVE[x.fix.kind], why: `${CHECK_MOVE[x.fix.kind].why} (${x.source})` }));
}
const checklistText = (check) => check.items.map((x) => `- ${x.label}: ${x.ok === null ? "n/a" : x.ok ? "yes" : "no"} (${x.source})`).join("\n");

export const COPILOT_CSS = `
.cp-brief{background:var(--ink);color:var(--surface);border-radius:16px;padding:18px 22px;display:flex;gap:20px;flex-wrap:wrap;align-items:center}
.cp-brief .eb{font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;font-weight:650;opacity:.7}
.cp-brief p{margin:6px 0 0;font-size:17px;line-height:1.4;font-weight:500}
.cp-ring{width:92px;height:92px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}
.cp-ring>div{width:72px;height:72px;border-radius:50%;background:var(--ink);display:flex;flex-direction:column;align-items:center;justify-content:center}
.cp-moves{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px;margin-top:12px}
.cp-move{border:1px solid var(--line);border-radius:12px;padding:13px 14px;display:flex;flex-direction:column;gap:7px;background:var(--surface);min-width:0}
.cp-move.top{background:color-mix(in srgb,var(--accent) 5%,var(--surface));border-color:color-mix(in srgb,var(--accent) 35%,var(--line))}
.cp-move h4{margin:0;font-size:14.5px;font-weight:650}
.cp-move p{margin:0;font-size:12.5px;color:var(--ink2);flex:1;line-height:1.45}
.cp-n{width:26px;height:26px;border-radius:8px;background:color-mix(in srgb,var(--accent) 14%,var(--surface));color:var(--accent-ink);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex:none}
.cp-tag{font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}
.cp-check{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:0 24px}
.cp-ck{display:flex;align-items:center;gap:10px;min-height:42px;border-bottom:1px solid var(--line)}
.cp-dot{width:20px;height:20px;border-radius:10px;flex:none;display:flex;align-items:center;justify-content:center;color:#fff}
.cp-link{border:none;background:none;color:var(--accent-ink);font:inherit;font-size:12.5px;font-weight:650;cursor:pointer;padding:4px 2px;white-space:nowrap}
.cp-need{display:flex;gap:10px;padding:10px 0;border-top:1px solid var(--line);align-items:flex-start}
.cp-bar{height:5px;border-radius:3px;background:var(--sunken);overflow:hidden;margin-top:6px}
.cp-bar i{display:block;height:100%;width:40%;background:var(--accent);border-radius:3px;animation:cpslide 1.6s ease-in-out infinite}
@keyframes cpslide{0%{transform:translateX(-100%)}100%{transform:translateX(260%)}}
@media (prefers-reduced-motion:reduce){.cp-bar i{animation:none;width:100%;opacity:.4}}
.cp-opt{height:34px;padding:0 12px;border-radius:17px;border:1px solid var(--line2);background:var(--surface);font:inherit;font-size:13px;color:var(--ink);cursor:pointer}
.cp-opt.on{border:2px solid var(--accent);background:color-mix(in srgb,var(--accent) 12%,var(--surface));font-weight:650}
.cp-q{padding:12px;border-radius:12px;background:color-mix(in srgb,var(--amber) 9%,var(--surface));border:1px solid color-mix(in srgb,var(--amber) 30%,var(--line))}
.cp-kv{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.cp-kv label{display:block;border:1px solid var(--line);border-radius:10px;padding:7px 10px}
.cp-kv label span{display:block;font-size:11.5px;color:var(--ink3)}
.cp-kv input,.cp-kv textarea{width:100%;border:none;outline:none;background:transparent;font:inherit;font-weight:600;color:var(--ink);padding:2px 0;resize:vertical}
.cp-res{border:1px solid var(--line);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:6px}
.cp-res.sel{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 5%,var(--surface))}
.cp-score{width:40px;height:40px;border-radius:10px;background:var(--ink);color:var(--surface);display:flex;align-items:center;justify-content:center;font-weight:750;flex:none}
.cp-steps div{display:flex;gap:10px;padding:7px 0;font-size:13px}
@media (max-width:640px){.cp-kv{grid-template-columns:1fr}}
`;

// "Something else": a free-text answer next to the preset options.
function OtherAnswer({ value, onSave, placeholder }) {
  const [open, setOpen] = useState(false); const [text, setText] = useState(value || "");
  useEffect(() => { if (value) setText(value); }, [value]);
  const save = () => { const t = text.trim(); if (!t) return; onSave(t); setOpen(false); };
  if (!open) return <button className={"cp-opt" + (value ? " on" : "")} onClick={() => setOpen(true)} title={value || "Type your own answer"}>{value ? `Something else: ${value.length > 48 ? value.slice(0, 46) + "…" : value}` : "Something else…"}</button>;
  return <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flex: "1 1 320px", minWidth: 0 }}>
    <input className="hw-input" autoFocus value={text} placeholder={placeholder || "Describe what you want"} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setOpen(false); }} style={{ flex: 1, minWidth: 0, height: 34 }} aria-label="Your own answer" />
    <button className="hw-btn primary sm" disabled={!text.trim()} onClick={save}>Save</button>
    <button className="hw-btn ghost sm" onClick={() => setOpen(false)}>Cancel</button>
  </span>;
}

// ───────── data hooks ─────────
function useAgentRuns(programId, orgId) {
  const [runs, setRuns] = useState(null); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useRunsTick();
  useEffect(() => {
    let alive = true;
    let q = supabase.from("plm_agent_runs").select("*").order("created_at", { ascending: false }).limit(40);
    if (programId) q = q.eq("program_id", programId);
    if (orgId) q = q.eq("org_id", orgId);
    q.then((r) => { if (alive) setRuns(r.error ? [] : r.data || []); }, () => alive && setRuns([]));
    return () => { alive = false; };
  }, [programId, orgId, tick]);
  const running = (runs || []).some((r) => r.status === "running" && Date.now() - new Date(r.created_at) < STALE_MS) || inflight.size > 0;
  useEffect(() => { if (!running) return; const t = setInterval(reload, 8000); return () => clearInterval(t); }, [running, reload]);
  useEffect(() => { const f = () => reload(); listeners.add(f); return () => listeners.delete(f); }, [reload]);
  return [runs, reload];
}

// ───────── program panel ─────────
// Turn a Copilot move into a task in the program's plan.
function MoveTask({ program, move }) {
  const [st, setSt] = useState("idle");
  const add = async () => {
    setSt("busy");
    const r = await callWork({ action: "add_task", program_id: program.id, title: move.title, description: move.why || "", priority: move.priority === "blocker" ? "urgent" : move.priority === "gap" ? "high" : "medium", stage: program.current_stage, source: "copilot" });
    setSt(r.success ? "done" : "err");
  };
  return <button className="hw-btn ghost sm" disabled={st === "busy" || st === "done"} onClick={add} title="Add this move to the program's tasks">
    <Icon name={st === "done" ? "check" : "plus"} size={13} />{st === "done" ? "Added to tasks" : st === "busy" ? "Adding…" : st === "err" ? "Couldn't add, retry" : "Add as task"}</button>;
}

export function CopilotPanel({ program, d, formula, ask, go, onUpdate, reload: reloadData, openFlow }) {
  const { orgId, user } = useAuth();
  const [runs, reloadRuns] = useAgentRuns(program.id, orgId);
  const check = useMemo(() => gateChecklist(program, d, formula), [program, d, formula]);
  const plan = (runs || []).find((r) => r.kind === "plan" && r.status === "done");
  const planning = (runs || []).some((r) => r.kind === "plan" && r.status === "running" && Date.now() - new Date(r.created_at) < STALE_MS);
  const [err, setErr] = useState(null); const [modal, setModal] = useState(null); const [answers, setAnswers] = useState({});
  const autoRan = useRef(false);

  const runPlan = useCallback(async () => {
    setErr(null);
    const ri = (runs || []).filter((r) => r.kind === "review_insight" && ["done", "reviewed"].includes(r.status)).slice(0, 6).map((r) => `- ${r.result?.title}: ${r.result?.insight || ""} Brief: ${r.result?.brief || ""}`).join("\n");
    const prior = plan?.result?.answers ? Object.entries(plan.result.answers).map(([q, a]) => `- ${q}: ${a}`).join("\n") : "";
    const extra = Object.entries(answers).map(([q, a]) => `- ${q}: ${a}`).join("\n");
    const allAnswers = { ...(plan?.result?.answers || {}), ...answers };
    // Each time the team answers, the next plan may ask less: 3 questions, then 1, then none.
    const rounds = (plan?.result?.rounds ?? (Object.keys(plan?.result?.answers || {}).length ? 1 : 0)) + (Object.keys(answers).length ? 1 : 0);
    const r = await startRun({ action: "plan", program_id: program.id, rounds, answers: allAnswers, checklist: checklistText(check) + (ri ? `\n\nCustomer review opportunities sent to this program:\n${ri}` : "") + ((prior || extra) ? `\n\nThe team answered:\n${[prior, extra].filter(Boolean).join("\n")}` : "") });
    if (!r.success) setErr(r.error); else setAnswers({});
    reloadRuns();
  }, [program.id, check, plan, answers, reloadRuns]);

  // First visit: plan automatically (not for launched programs).
  useEffect(() => {
    if (runs && !plan && !planning && !autoRan.current && program.current_stage !== "launched") { autoRan.current = true; runPlan(); }
  }, [runs, plan, planning]); // eslint-disable-line react-hooks/exhaustive-deps

  const moves = (plan?.result?.moves?.length ? plan.result.moves : fallbackMoves(check));
  const questions = plan?.result?.questions_skipped ? [] : (plan?.result?.questions || []).filter((q) => !(plan?.result?.answers || {})[q.question]);
  const review = (runs || []).filter((r) => r.kind.startsWith("source_") && r.status === "done");
  const working = (runs || []).filter((r) => r.status === "running" && Date.now() - new Date(r.created_at) < STALE_MS && r.kind !== "plan");
  const failed = (runs || []).filter((r) => r.status === "failed" && r.kind !== "plan" && r.kind.startsWith("source_") && Date.now() - new Date(r.created_at) < 864e5);
  const fromReviews = (runs || []).filter((r) => r.kind === "review_insight" && r.status === "done");

  const act = async (kind, move) => {
    if (kind === "source_cm" || kind === "source_rm" || kind === "source_packaging") return openFlow(kind);
    if (kind === "draft_formula") return ask(move?.prompt || `Draft a starting formula (v0.1) for ${program.name}${program.description ? ` (${program.description})` : ""} that can deliver its desired claims (${(program.desired_claims || []).join(", ") || "none recorded"}) for ${(program.target_markets_v2 || []).join(", ") || "the US"}. Benchmark leading products in this category, explain the role and level of each ingredient, then create it in Helm with create_formulation and add_formula_items.`, "chemist");
    if (kind === "design_experiment") return ask(move?.prompt || `Design the first experiment (DOE) for ${program.name}'s current formula: factors, levels, responses and run matrix. Then create it in Helm with create_experiment.`, "chemist");
    if (kind === "ask") return ask(move?.prompt || move?.title, "chemist");
    if (kind === "claims_review") return go("claims");
    if (kind === "stage_readiness") return go("gates");
    if (kind === "set_price") return go("pricing");
    if (kind === "link_project") return go("timeline", "projects");
    if (kind === "go_claims") return go("claims", "tests");
    if (kind === "go_launch") return go("launch", "issues");
    if (kind === "set_launch_date") return setModal({ kind: "date" });
    if (kind === "edit_brief") return setModal({ kind: "brief" });
    if (kind === "setup_claims") {
      const claims = program.desired_claims || [];
      if (!claims.length) return setModal({ kind: "brief" });
      const rows = claims.map((t) => ({ org_id: orgId, program_id: program.id, claim_text: t, claim_type: claimType(t), claim_category: "primary", status: "proposed", created_by: user?.id || null }));
      const { error } = await supabase.from("plm_claims").insert(rows);
      if (error) setErr("Couldn't create the claims: " + error.message); else { reloadData(); go("claims"); }
    }
  };
  const markRun = async (r, status) => { await supabase.from("plm_agent_runs").update({ status, reviewed_at: new Date().toISOString() }).eq("id", r.id); reloadRuns(); };
  const skipQuestions = async () => { setAnswers({}); if (plan) await supabase.from("plm_agent_runs").update({ result: { ...plan.result, questions_skipped: true } }).eq("id", plan.id); reloadRuns(); };
  const saveAnswer = async (q, a) => {
    setAnswers((p) => ({ ...p, [q.question]: a }));
    if (plan) await supabase.from("plm_agent_runs").update({ result: { ...plan.result, answers: { ...(plan.result.answers || {}), [q.question]: a } } }).eq("id", plan.id);
  };

  const pctDone = check.total ? Math.round((check.done / check.total) * 100) : 0;
  const ringCol = pctDone >= 80 ? "var(--green)" : pctDone >= 40 ? "var(--amber)" : "var(--coral)";
  const headline = plan?.result?.headline || (planning ? "Reading this program's data and planning the next moves…" : check.items.some((x) => x.ok === false) ? `${check.items.filter((x) => x.ok === false).length} things stand between ${STAGE_LABEL[check.stage] || "this stage"} and ${STAGE_LABEL[check.next] || "launch"}.` : "Everything this stage needs is in place.");
  const needCount = review.length + questions.length + fromReviews.length;

  return <>
    <style dangerouslySetInnerHTML={{ __html: COPILOT_CSS }} />
    <div className="cp-brief">
      <div style={{ flex: "1 1 360px", minWidth: 0 }}>
        <div className="eb">Copilot{plan ? ` · planned ${ago(plan.finished_at || plan.created_at)}` : planning ? " · planning" : ""}</div>
        <p>{headline}</p>
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button className="hw-btn sm" style={{ background: "transparent", color: "inherit", borderColor: "rgba(255,255,255,.35)" }} disabled={planning} onClick={runPlan}><Icon name="repeat" size={13} />{planning ? "Planning…" : "Re-plan"}</button>
          {needCount > 0 && <span style={{ fontSize: 12.5, opacity: .8, alignSelf: "center" }}>{needCount} waiting for you</span>}
        </div>
      </div>
      {check.total > 0 && <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 5 }}>
        <div className="cp-ring" style={{ background: `conic-gradient(${ringCol} 0 ${pctDone}%, rgba(255,255,255,.14) ${pctDone}% 100%)` }}><div><b style={{ fontSize: 21 }}>{check.done}/{check.total}</b><span style={{ fontSize: 10.5, opacity: .7 }}>gate items</span></div></div>
        <span style={{ fontSize: 11.5, opacity: .75 }}>To leave {STAGE_LABEL[check.stage]}</span>
      </div>}
    </div>
    {err && <div className="pv-card" style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div>}

    {(review.length > 0 || questions.length > 0 || working.length > 0 || failed.length > 0 || fromReviews.length > 0) && <div className="pv-card">
      <div className="pv-h">Needs you<span className="sp" />{working.length > 0 && <span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>{working.length} agent{working.length > 1 ? "s" : ""} working</span>}</div>
      {review.map((r) => <div key={r.id} className="cp-need">
        <Icon name="factory" size={16} style={{ color: "var(--accent)", marginTop: 2 }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>{r.title}: {(r.result?.results || []).length} found</b><div style={{ fontSize: 12.5, color: "var(--ink3)" }}>Finished {ago(r.finished_at)} · every result links to a source{r.result?.dropped_unverified ? ` · ${r.result.dropped_unverified} left out (no source)` : ""}</div></span>
        <button className="hw-btn primary sm" onClick={() => setModal({ kind: "review", run: r })}>Review</button>
        <button className="hw-icb" title="Dismiss" onClick={() => markRun(r, "dismissed")}><Icon name="x" size={14} /></button>
      </div>)}
      {fromReviews.map((r) => <div key={r.id} className="cp-need">
        <Icon name="star" size={16} style={{ color: "var(--accent)", marginTop: 2 }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>From reviews: {r.result?.title}</b><div style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 2 }}>{r.result?.insight}</div>{r.result?.brief && <div style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 4 }}>{r.result.brief}</div>}</span>
        <button className="hw-btn sm" onClick={() => ask(`Customer reviews point to this opportunity for ${program.name}: ${r.result?.title}. ${r.result?.insight} Brief: ${r.result?.brief || ""} What should we change in the formula, pack or claims, and how would we test it?`, "chemist")}>Ask the chemist</button>
        <button className="hw-btn primary sm" onClick={() => markRun(r, "reviewed")}>Add to plan</button>
      </div>)}
      {questions.length > 0 && <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--ink3)", padding: "6px 0 2px" }}><span style={{ flex: 1 }}>Optional: {questions.length === 1 ? "one question" : `${questions.length} questions`} that would sharpen the plan. The next moves below are ready either way.</span><button className="rv-link" style={{ fontSize: 12.5 }} onClick={skipQuestions}>Skip, the plan is fine</button></div>}
      {questions.map((q) => <div key={q.question} className="cp-need">
        <Icon name="msg" size={16} style={{ color: "var(--amber)", marginTop: 2 }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>{q.question}</b>{q.why && <div style={{ fontSize: 12.5, color: "var(--ink3)" }}>{q.why}</div>}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 7 }}>{(q.options || []).map((o) => <button key={o} className={"cp-opt" + (answers[q.question] === o ? " on" : "")} onClick={() => saveAnswer(q, o)}>{o}</button>)}
            <OtherAnswer value={answers[q.question] && !(q.options || []).includes(answers[q.question]) ? answers[q.question] : ""} onSave={(t) => saveAnswer(q, t)} placeholder="e.g. once a month, but a 24-tablet pack" /></div>
        </span>
      </div>)}
      {Object.keys(answers).length > 0 && <div style={{ paddingTop: 8 }}><button className="hw-btn primary sm" onClick={runPlan} disabled={planning}>{planning ? "Updating the plan…" : "Update the plan with my answers"}</button></div>}
      {working.map((r) => <div key={r.id} className="cp-need">
        <span className="cp-dot" style={{ background: "var(--accent)", width: 10, height: 10, marginTop: 5 }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>{r.title}</b><div style={{ fontSize: 12.5, color: "var(--ink3)" }}>Searching and checking sources · {elapsed(r.created_at)} · keeps going if you leave</div><div className="cp-bar"><i /></div></span>
      </div>)}
      {failed.map((r) => <div key={r.id} className="cp-need">
        <Icon name="alert" size={16} style={{ color: "var(--coral)", marginTop: 2 }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>{r.title} didn't finish</b><div style={{ fontSize: 12.5, color: "var(--ink3)" }}>{r.error || "Unknown error"}</div></span>
        <button className="hw-btn sm" onClick={() => openFlow(r.kind, r.input?.brief)}>Try again</button>
        <button className="hw-icb" title="Dismiss" onClick={() => markRun(r, "dismissed")}><Icon name="x" size={14} /></button>
      </div>)}
    </div>}

    <div className="pv-card">
      <div className="pv-h">Next moves<span className="sp" /><span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>{plan ? "Planned from this program's data" : planning ? "Planning…" : "From the gate checklist"}</span></div>
      {!moves.length ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>Nothing to do right now.</div> : <div className="cp-moves">{moves.map((m, i) => <div key={i} className={"cp-move" + (i < 2 ? " top" : "")}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}><span className="cp-n">{i + 1}</span><span className="cp-tag" style={{ color: m.priority === "blocker" ? "var(--coral)" : m.priority === "gap" ? "var(--amber)" : "var(--accent-ink)" }}>{m.priority === "blocker" ? "Blocker" : m.priority === "gap" ? "Gap" : "Improve"}</span><span style={{ flex: 1 }} /><span style={{ fontSize: 11.5, color: "var(--ink3)" }}>{m.effort}</span></div>
        <h4>{m.title}</h4><p>{m.why}</p>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><button className={"hw-btn sm" + (i < 2 ? " primary" : "")} onClick={() => act(m.kind, m)}>{m.cta || "Start"}</button>
          <MoveTask program={program} move={m} /></div>
      </div>)}</div>}
    </div>

    {check.items.length > 0 && <div className="pv-card">
      <div className="pv-h">{STAGE_LABEL[check.stage]} gate checklist<span className="sp" /><span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>Ticks itself from Helm data</span></div>
      <div className="cp-check">{check.items.map((x) => <div key={x.key} className="cp-ck">
        <span className="cp-dot" style={{ background: x.ok === null ? "var(--ink4,#9aa)" : x.ok ? "var(--green)" : x.from < STAGES.indexOf(check.stage) ? "var(--coral)" : "var(--amber)" }}>{x.ok ? <Icon name="check" size={12} sw={3} /> : x.ok === null ? "–" : "!"}</span>
        <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: "block", fontWeight: 550, fontSize: 13.5 }}>{x.label}</span><span style={{ display: "block", fontSize: 12, color: "var(--ink3)" }}>{x.source}</span></span>
        {x.ok === false && <button className="cp-link" onClick={() => act(x.fix.kind)}>{x.fix.label}</button>}
      </div>)}</div>
    </div>}

    {modal?.kind === "review" && <ReviewModal program={program} run={modal.run} onClose={() => setModal(null)} onDone={() => { setModal(null); reloadRuns(); reloadData(); }} go={go} />}
    {modal?.kind === "date" && <DateModal program={program} onUpdate={onUpdate} onClose={() => setModal(null)} ask={ask} />}
    {modal?.kind === "brief" && <BriefModal program={program} onUpdate={onUpdate} onClose={() => setModal(null)} />}
  </>;
}
function claimType(t) { return /plant|biodegrad|recycl|plastic|eco|refill|compost|carbon|sustainab/i.test(t) ? "sustainability" : /free|no |without|non-?toxic|safe/i.test(t) ? "ingredient" : "efficacy"; }

function DateModal({ program, onUpdate, onClose, ask }) {
  const [v, setV] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const save = async () => { setBusy(true); const { data, error } = await supabase.from("plm_programs").update({ target_launch_date: v }).eq("id", program.id).select().single(); setBusy(false); if (error) setErr(error.message); else { onUpdate && onUpdate(data); onClose(); } };
  return <Modal title="Re-plan the launch date" onClose={onClose} width={480} footer={<><button className="hw-btn" onClick={() => { onClose(); ask(`Propose a realistic target launch date for ${program.name}, working back from where it is now (stage ${program.current_stage}). Use typical lead times for this format: formula finalisation, contract manufacturer onboarding, stability testing, artwork and first production run. Give the date and the critical path.`, "chemist"); }}><Icon name="spark" size={14} />Ask the copilot to propose one</button><button className="hw-btn primary" disabled={!v || busy} onClick={save}>Save date</button></>}>
    <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--ink3)" }}>Current target: {program.target_launch_date ? String(program.target_launch_date).slice(0, 10) : "none"}.</p>
    <input type="date" className="hw-input" value={v} min={today()} onChange={(e) => setV(e.target.value)} />
    {err && <div style={{ color: "var(--coral)", fontSize: 12.5, marginTop: 8 }}>{err}</div>}
  </Modal>;
}
function BriefModal({ program, onUpdate, onClose }) {
  const [f, setF] = useState({ description: program.description || "", markets: (program.target_markets_v2 || []).join(", "), claims: (program.desired_claims || []).join("\n") });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const save = async () => {
    setBusy(true);
    const patch = { description: f.description || null, target_markets_v2: f.markets.split(",").map((x) => x.trim()).filter(Boolean), desired_claims: f.claims.split("\n").map((x) => x.trim()).filter(Boolean) };
    const { data, error } = await supabase.from("plm_programs").update(patch).eq("id", program.id).select().single(); setBusy(false);
    if (error) setErr(error.message); else { onUpdate && onUpdate(data); onClose(); }
  };
  return <Modal title="Product brief" onClose={onClose} width={560} footer={<button className="hw-btn primary" disabled={busy} onClick={save}>Save</button>}>
    <div className="cp-kv" style={{ gridTemplateColumns: "1fr" }}>
      <label><span>What it is, who it's for</span><textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label><span>Target markets (comma separated)</span><input value={f.markets} placeholder="US, CA" onChange={(e) => setF({ ...f, markets: e.target.value })} /></label>
      <label><span>Desired claims (one per line)</span><textarea rows={4} value={f.claims} onChange={(e) => setF({ ...f, claims: e.target.value })} /></label>
    </div>
    {err && <div style={{ color: "var(--coral)", fontSize: 12.5, marginTop: 8 }}>{err}</div>}
  </Modal>;
}

// ───────── guided flow: brief → run → review ─────────
const FLOW = {
  source_cm: { title: "Find a contract manufacturer", run: "Searching for manufacturers", unit: "manufacturers", type: "contract_manufacturer",
    qs: [{ key: "volume", q: "How many units a year at launch?", opts: ["Under 50k", "50k–250k", "250k–1M", "Over 1M"] },
      { key: "must_haves", q: "Must-haves for the manufacturer?", multi: true, opts: ["EPA Safer Choice experience", "Formulates in-house", "Enzyme handling", "Powder or tablet pressing", "Liquid filling", "Water-soluble film (PVA) handling", "ISO 9001 or GMP", "Small first runs"] }] },
  source_packaging: { title: "Find packaging suppliers", run: "Searching for packaging suppliers", unit: "suppliers", type: "packaging",
    qs: [{ key: "format", q: "What packaging?", opts: ["Bottle and trigger", "Refill pouch", "Carton or box", "Mailer or envelope", "Jar or tub"] },
      { key: "material", q: "Material preference?", multi: true, opts: ["Paper or fibre", "Recycled plastic (PCR)", "Aluminium", "Compostable", "Plastic-free"] },
      { key: "volume", q: "Units a year?", opts: ["Under 50k", "50k–250k", "250k–1M", "Over 1M"] }] },
  source_rm: { title: "Source raw materials", run: "Finding grades and suppliers", unit: "options", type: "ingredient",
    qs: [{ key: "priority", q: "What matters most?", multi: true, opts: ["Lowest cost", "Certified for our claims", "US-based supplier", "Low MOQ", "Second source for risk"] }] },
};
function prefill(kind, program, formula) {
  const b = {
    product: [program.name, program.category, program.description].filter(Boolean).join(" — ").slice(0, 300),
    markets: (program.target_markets_v2 || []).join(", ") || "",
    channels: (program.channels_v2 || []).join(", ") || "",
    claims: (program.desired_claims || []).join(", ") || "",
    target_unit_price: program.target_unit_price ? `$${program.target_unit_price}` : "",
    near: HOME_NODES,
  };
  if (kind === "source_cm") b.formula = formula?.items?.length ? `${formula.formula.name} ${formula.formula.version || ""} (${formula.items.length} ingredients)` : "Not drafted yet; the manufacturer may formulate";
  return b;
}
const BRIEF_LABEL = { product: "Product", markets: "Markets", channels: "Channels", claims: "Claims", target_unit_price: "Target retail price", near: "Near our warehouses", formula: "Formula" };

export function GuidedFlow({ program, formula, kind, initialBrief, onClose, onDone, go }) {
  const F = FLOW[kind] || FLOW.source_cm;
  const [brief, setBrief] = useState(() => ({ ...prefill(kind, program, formula), ...(initialBrief || {}) }));
  const [ans, setAns] = useState({});
  const ingredients = useMemo(() => (formula?.items || []).map((i) => ({ name: i.ingredient_name, function: i.function_in_formula, pct: i.quantity })), [formula]);
  const missing = useMemo(() => new Set(formula?.analysis?.cost?.missing_prices || []), [formula]);
  const [picked, setPicked] = useState(() => new Set(ingredients.filter((i) => missing.has(i.name)).map((i) => i.name)));
  const [step, setStep] = useState("brief"); const [run, setRun] = useState(null); const [err, setErr] = useState(null); const [, setT] = useState(0);
  useEffect(() => { if (step !== "run") return; const t = setInterval(() => setT((x) => x + 1), 1000); return () => clearInterval(t); }, [step]);
  const started = useRef(null);
  const pick = (q, o) => setAns((p) => { if (!q.multi) return { ...p, [q.key]: o, [q.key + "__other"]: undefined }; const s = new Set(p[q.key] || []); s.has(o) ? s.delete(o) : s.add(o); return { ...p, [q.key]: [...s] }; });
  const canStart = kind !== "source_rm" || picked.size > 0;
  const start = async () => {
    setErr(null); setStep("run"); started.current = new Date().toISOString();
    const merged = {};
    for (const q of F.qs) { const v = [].concat(ans[q.key] || [], ans[q.key + "__other"] || []).filter(Boolean); if (v.length) merged[q.key] = v.join(", "); }
    const full = { ...brief, ...merged };
    const r = await startRun({ action: "source", kind, program_id: program.id, brief: full, items: kind === "source_rm" ? ingredients.filter((i) => picked.has(i.name)) : undefined });
    if (!r.success) { setErr(r.error); setStep("brief"); return; }
    setRun(r.run); setStep("review"); onDone && onDone();
  };
  if (step === "review" && run) return <ReviewModal program={program} run={run} onClose={onClose} onDone={() => { onDone && onDone(); onClose(); }} go={go} />;
  return <Modal title={F.title} onClose={onClose} width={680} footer={step === "brief"
    ? <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>Takes a few minutes. You can close this; the result waits under Needs you.</span><button className="hw-btn primary" disabled={!canStart} onClick={start}><Icon name="spark" size={14} />Start search</button></>
    : <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>Running for {started.current ? elapsed(started.current) : "0:00"}</span><button className="hw-btn" onClick={onClose}>Run in background</button></>}>
    {step === "brief" ? <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>I filled in what Helm already knows about <b>{program.name}</b>. Change anything that's wrong, and answer what I couldn't work out.</p>
      <div className="cp-kv">{Object.keys(brief).map((k) => <label key={k}><span>{BRIEF_LABEL[k] || k}</span><input value={brief[k]} placeholder="Not set" onChange={(e) => setBrief({ ...brief, [k]: e.target.value })} /></label>)}</div>
      {kind === "source_rm" && <div className="cp-q" style={{ background: "var(--surface)", borderColor: "var(--line)" }}>
        <div style={{ fontWeight: 650, marginBottom: 6 }}>Which ingredients?</div>
        {!ingredients.length ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>This program has no formula with ingredients yet. Draft a formula first.</div>
          : <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{ingredients.map((i) => <button key={i.name} className={"cp-opt" + (picked.has(i.name) ? " on" : "")} onClick={() => setPicked((p) => { const s = new Set(p); s.has(i.name) ? s.delete(i.name) : s.add(i.name); return s; })}>{i.name}{missing.has(i.name) ? " · no price" : ""}</button>)}</div>}
      </div>}
      {F.qs.map((q) => <div key={q.key} className="cp-q">
        <div style={{ fontWeight: 650 }}>{q.q}</div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>{q.opts.map((o) => { const on = q.multi ? (ans[q.key] || []).includes(o) : ans[q.key] === o; return <button key={o} className={"cp-opt" + (on ? " on" : "")} onClick={() => pick(q, o)}>{o}</button>; })}
          <OtherAnswer value={ans[q.key + "__other"] || ""} onSave={(t) => setAns((p) => ({ ...p, [q.key + "__other"]: t, ...(q.multi ? {} : { [q.key]: undefined }) }))} /></div>
      </div>)}
      {err && <div style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div>}
    </div> : <div>
      <h3 style={{ margin: "0 0 4px", fontSize: 18 }}>{F.run}</h3>
      <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--ink3)" }}>Every result needs a page that backs it up. Anything I can't verify is left out.</p>
      <div className="cp-bar" style={{ marginBottom: 12 }}><i /></div>
      <div className="cp-steps">{["Read the program, formula and sourcing in Helm", "Search the web for candidates", "Open each candidate's own pages to check what they do", "Score each against your brief", "Write the shortlist with its sources"].map((s, i) => <div key={i}><Icon name="check" size={15} style={{ color: "var(--ink4,#9aa)" }} />{s}</div>)}</div>
      <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "var(--sunken)", fontSize: 12.5, color: "var(--ink2)" }}>Close this whenever you like. The run carries on, and the result shows under <b>Needs you</b> on the program's overview.</div>
    </div>}
  </Modal>;
}

function ReviewModal({ program, run, onClose, onDone, go }) {
  const { orgId, user } = useAuth();
  const F = FLOW[run.kind] || FLOW.source_cm;
  const results = run.result?.results || [];
  const [sel, setSel] = useState(() => new Set(results.filter((r) => r.fit_score >= 70).map((_, i) => i)));
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null); const [done, setDone] = useState(null);
  const chosen = results.map((r, i) => ({ r, i })).filter(({ i }) => sel.has(i)).map(({ r }) => r);
  const track = async (andRfp) => {
    setBusy(true); setErr(null);
    const stamp = new Date().toISOString().slice(0, 10);
    const rows = chosen.map((r) => ({ org_id: orgId, program_id: program.id, sourcing_type: F.type, name: r.for_item || (F.type === "contract_manufacturer" ? "Contract manufacturing" : F.type === "packaging" ? "Packaging" : r.offering || "Ingredient"), description: [r.offering, r.location].filter(Boolean).join(" · ").slice(0, 300) || null, supplier_name: r.supplier_name, supplier_url: r.website || r.source_url, status: "considering", notes: [`Found by the PLM copilot on ${stamp}. Source: ${r.source_url}`, `Why: ${r.why}`, r.certifications?.length ? `Certifications (per source): ${r.certifications.join(", ")}` : null, r.moq_note ? `MOQ: ${r.moq_note}` : null, r.price_note ? `Price: ${r.price_note}` : null, r.risks ? `To check: ${r.risks}` : null, `Fit score: ${r.fit_score}/100`].filter(Boolean).join("\n"), created_by: user?.id || null }));
    const { error } = rows.length ? await supabase.from("plm_sourcing").insert(rows) : { error: null };
    if (error) { setBusy(false); setErr("Couldn't save to Sourcing: " + error.message); return; }
    let rfpMsg = "";
    if (andRfp && F.type !== "ingredient") {
      const { error: e2 } = await supabase.from("plm_rfps").insert({ org_id: orgId, program_id: program.id, name: `${program.name} — ${F.type === "packaging" ? "packaging" : "contract manufacturing"}`, rfp_type: F.type, status: "draft", internal_notes: `Shortlisted by the PLM copilot on ${stamp}:\n${chosen.map((r) => `- ${r.supplier_name} (${r.website || r.source_url})`).join("\n")}`, created_by: user?.id || null });
      rfpMsg = e2 ? ` The RFP draft failed: ${e2.message}` : " Draft RFP created.";
    }
    await supabase.from("plm_agent_runs").update({ status: "reviewed", reviewed_at: new Date().toISOString() }).eq("id", run.id);
    setBusy(false); setDone(`${rows.length} added to Sourcing as "considering".${rfpMsg}`);
  };
  return <Modal title={`${F.title}: ${results.length} found`} onClose={done ? onDone : onClose} width={760} footer={done
    ? <><span style={{ flex: 1, fontSize: 13, color: "var(--green)" }}>{done}</span><button className="hw-btn" onClick={() => { onDone(); go && go("sourcing", "rfps"); }}>Open RFPs</button><button className="hw-btn primary" onClick={() => { onDone(); go && go("sourcing"); }}>Open Sourcing</button></>
    : <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>{sel.size} selected</span>
      {F.type !== "ingredient" && <button className="hw-btn" disabled={busy || !sel.size} onClick={() => track(true)}>Track and start an RFP</button>}
      <button className="hw-btn primary" disabled={busy || !sel.size} onClick={() => track(false)}>{busy ? "Saving…" : `Track ${sel.size} in Sourcing`}</button></>}>
    {!results.length ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>No result could be verified with a source page. {run.result?.notes || "Try widening the brief."}</div>
      : <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {run.result?.notes && <div style={{ fontSize: 12.5, color: "var(--ink2)", padding: "8px 10px", background: "var(--sunken)", borderRadius: 8 }}>{run.result.notes}</div>}
        {results.map((r, i) => <label key={i} className={"cp-res" + (sel.has(i) ? " sel" : "")} style={{ cursor: "pointer" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="cp-score">{r.fit_score}</span>
            <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: "block" }}>{r.supplier_name}{r.offering ? ` · ${r.offering}` : ""}</b><span style={{ fontSize: 12, color: "var(--ink3)" }}>{[r.for_item && run.kind === "source_rm" ? `For ${r.for_item}` : null, r.location].filter(Boolean).join(" · ")}</span></span>
            <input type="checkbox" checked={sel.has(i)} onChange={() => setSel((p) => { const s = new Set(p); s.has(i) ? s.delete(i) : s.add(i); return s; })} style={{ width: 18, height: 18 }} aria-label={`Select ${r.supplier_name}`} />
          </div>
          <div style={{ fontSize: 13, color: "var(--ink2)" }}>{r.why}</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
            <a href={r.source_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: "var(--accent-ink)", fontWeight: 600 }}>Source: {host(r.source_url)}</a>
            {(r.certifications || []).slice(0, 4).map((c) => <Chip key={c} t="teal">{c}</Chip>)}
            {r.moq_note && <Chip t="slate">MOQ {r.moq_note}</Chip>}
            {r.price_note && <Chip t="green">{r.price_note}</Chip>}
            {r.risks && <Chip t="amber">{r.risks.length > 70 ? r.risks.slice(0, 68) + "…" : r.risks}</Chip>}
          </div>
        </label>)}
      </div>}
    {err && <div style={{ color: "var(--coral)", fontSize: 13, marginTop: 10 }}>{err}</div>}
  </Modal>;
}

// ───────── new program from a description ─────────
const MOVE_LABEL = { benchmark: ["Benchmark competitors", "Done as part of the brief"], draft_formula: ["Draft a starting formula", "Formula agent, creates v0.1 in Helm"], source_cm: ["Find contract manufacturers", "Sourcing agent, result waits for review"], setup_claims: ["Set up the claims to prove", "From the brief"], link_project: ["Create a launch project", "Later, from Timeline"] };
export function IntakeModal({ onClose, onCreated, initialText }) {
  const { orgId, user } = useAuth();
  const [text, setText] = useState(initialText || ""); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const [b, setB] = useState(null); const [moves, setMoves] = useState(new Set(["draft_formula", "source_cm", "setup_claims"])); const [, setT] = useState(0); const t0 = useRef(null);
  useEffect(() => { if (!busy) return; const t = setInterval(() => setT((x) => x + 1), 1000); return () => clearInterval(t); }, [busy]);
  const draft = async () => {
    setBusy(true); setErr(null); t0.current = new Date().toISOString();
    const r = await callCopilot({ action: "intake", description: text });
    setBusy(false);
    if (!r.success) { setErr(r.error); return; }
    const x = r.run.result;
    setB({ ...x, markets: (x.markets || []).join(", "), channels: (x.channels || []).join(", "), claims: (x.desired_claims || []).join("\n"), target_unit_price: x.target_unit_price ?? "", target_gross_margin_pct: x.target_gross_margin_pct ?? "", target_launch_date: x.target_launch_date || "" });
    if (x.first_moves?.length) setMoves(new Set(x.first_moves.filter((m) => m !== "benchmark" && m !== "link_project")));
  };
  const create = async () => {
    setBusy(true); setErr(null);
    const payload = { org_id: orgId, name: b.name, description: [b.description, b.form ? `Form: ${b.form}` : null].filter(Boolean).join("\n"), category: b.category || null, program_type: b.program_type || "new_product", target_consumer: b.target_consumer || null,
      target_markets_v2: String(b.markets).split(",").map((x) => x.trim()).filter(Boolean), channels_v2: String(b.channels).split(",").map((x) => x.trim()).filter(Boolean), desired_claims: String(b.claims).split("\n").map((x) => x.trim()).filter(Boolean),
      target_unit_price: b.target_unit_price === "" ? null : Number(b.target_unit_price) || null, target_gross_margin_pct: b.target_gross_margin_pct === "" ? null : Number(b.target_gross_margin_pct) || null,
      target_launch_date: /^\d{4}-\d{2}-\d{2}$/.test(b.target_launch_date) ? b.target_launch_date : null, current_stage: "ideation", priority: "medium", created_by: user?.id || null };
    const { data: prog, error } = await supabase.from("plm_programs").insert(payload).select().single();
    if (error) { setBusy(false); setErr("Couldn't create the program: " + error.message); return; }
    callWork({ action: "ensure_project", program_id: prog.id });
    if (moves.has("setup_claims") && payload.desired_claims.length) await supabase.from("plm_claims").insert(payload.desired_claims.map((t) => ({ org_id: orgId, program_id: prog.id, claim_text: t, claim_type: claimType(t), claim_category: "primary", status: "proposed", created_by: user?.id || null })));
    if (moves.has("source_cm")) startRun({ action: "source", kind: "source_cm", program_id: prog.id, brief: { product: [prog.name, prog.category, b.description].filter(Boolean).join(" — ").slice(0, 300), markets: b.markets, channels: b.channels, claims: payload.desired_claims.join(", "), target_unit_price: payload.target_unit_price ? `$${payload.target_unit_price}` : "", near: HOME_NODES } });
    if (moves.has("draft_formula")) askAdvisor({ program_id: prog.id, mode: "chemist", question: `Draft a starting formula (v0.1) for the new program ${prog.name}: ${b.description}. It must support these claims: ${payload.desired_claims.join(", ") || "none yet"}. Benchmark leading products in this category, explain each ingredient's role and level, then create it in Helm with create_formulation and add_formula_items.` });
    setBusy(false); onCreated(prog);
  };
  const set = (k) => (e) => setB({ ...b, [k]: e.target.value });
  return <Modal title="New program" onClose={onClose} width={860} footer={!b
    ? <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>{busy ? `Drafting… ${elapsed(t0.current)} (checks competitors and rules on the web)` : "Or use the step-by-step form instead."}</span><button className="hw-btn primary" disabled={busy || text.trim().length < 12} onClick={draft}><Icon name="spark" size={14} />{busy ? "Drafting…" : "Draft the brief"}</button></>
    : <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>Creates the program in Ideation. Everything stays editable.</span><button className="hw-btn" onClick={() => setB(null)}>Back</button><button className="hw-btn primary" disabled={busy || !b.name} onClick={create}>{busy ? "Creating…" : `Create program${moves.size ? ` and start ${moves.size} move${moves.size > 1 ? "s" : ""}` : ""}`}</button></>}>
    <style dangerouslySetInnerHTML={{ __html: COPILOT_CSS }} />
    {!b ? <div>
      <div style={{ fontSize: 20, fontWeight: 650, marginBottom: 8 }}>Describe the product. I'll draft the brief and the plan.</div>
      <textarea className="hw-input" rows={4} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. A refillable toilet bowl cleaner tablet for the US, no blue dye, under $15 for 3 months, sold on subscription and Amazon." style={{ width: "100%", height: "auto", padding: 12, fontSize: 14.5, lineHeight: 1.45 }} />
      {busy && <div className="cp-bar" style={{ marginTop: 12 }}><i /></div>}
      {err && <div style={{ color: "var(--coral)", fontSize: 13, marginTop: 8 }}>{err}</div>}
    </div> : <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
      <div style={{ flex: "999 1 440px", minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="cp-kv">
          <label><span>Name</span><input value={b.name} onChange={set("name")} /></label>
          <label><span>Category</span><input value={b.category || ""} onChange={set("category")} /></label>
          <label style={{ gridColumn: "1/-1" }}><span>Description</span><textarea rows={2} value={b.description || ""} onChange={set("description")} /></label>
          <label><span>Markets</span><input value={b.markets} onChange={set("markets")} /></label>
          <label><span>Channels</span><input value={b.channels} onChange={set("channels")} /></label>
          <label><span>Target retail price ($)</span><input value={b.target_unit_price} onChange={set("target_unit_price")} placeholder={b.price_note || "Not set"} /></label>
          <label><span>Target gross margin (%)</span><input value={b.target_gross_margin_pct} onChange={set("target_gross_margin_pct")} placeholder="Not set" /></label>
          <label><span>Target launch (YYYY-MM-DD)</span><input value={b.target_launch_date} onChange={set("target_launch_date")} /></label>
          <label><span>Who it's for</span><input value={b.target_consumer || ""} onChange={set("target_consumer")} /></label>
          <label style={{ gridColumn: "1/-1" }}><span>Claims to prove (one per line)</span><textarea rows={3} value={b.claims} onChange={set("claims")} /></label>
        </div>
        {(b.benchmarks?.length > 0 || b.regulatory_notes?.length > 0 || b.open_questions?.length > 0) && <div style={{ padding: 12, borderRadius: 12, background: "var(--sunken)", fontSize: 13 }}>
          {b.benchmarks?.length > 0 && <><b>Competitors found</b><ul style={{ margin: "4px 0 8px", paddingLeft: 18 }}>{b.benchmarks.map((x, i) => <li key={i}><a href={x.url} target="_blank" rel="noreferrer" style={{ color: "var(--accent-ink)" }}>{x.name}</a>{[x.price, x.pack].filter(Boolean).length ? ` · ${[x.price, x.pack].filter(Boolean).join(", ")}` : ""}{x.note ? `: ${x.note}` : ""}</li>)}</ul></>}
          {b.regulatory_notes?.length > 0 && <><b>Rules to watch</b><ul style={{ margin: "4px 0 8px", paddingLeft: 18 }}>{b.regulatory_notes.map((x, i) => <li key={i}>{x.note}{x.url && <> (<a href={x.url} target="_blank" rel="noreferrer" style={{ color: "var(--accent-ink)" }}>{host(x.url)}</a>)</>}</li>)}</ul></>}
          {b.open_questions?.length > 0 && <><b>Open questions</b><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{b.open_questions.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
        </div>}
      </div>
      <div style={{ flex: "1 1 240px", minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        <b>First moves</b>
        <span style={{ fontSize: 12.5, color: "var(--ink3)" }}>Ticked ones start as soon as the program is created.</span>
        {["draft_formula", "source_cm", "setup_claims"].map((k) => <label key={k} className={"cp-res" + (moves.has(k) ? " sel" : "")} style={{ flexDirection: "row", gap: 10, cursor: "pointer" }}>
          <input type="checkbox" checked={moves.has(k)} onChange={() => setMoves((p) => { const s = new Set(p); s.has(k) ? s.delete(k) : s.add(k); return s; })} style={{ width: 18, height: 18 }} />
          <span><b style={{ display: "block", fontSize: 13.5 }}>{MOVE_LABEL[k][0]}</b><span style={{ fontSize: 12, color: "var(--ink3)" }}>{MOVE_LABEL[k][1]}</span></span>
        </label>)}
        {err && <div style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div>}
      </div>
    </div>}
  </Modal>;
}

// ───────── portfolio briefing (PLM home) ─────────
export function CopilotBriefing({ programs, onOpen, onNew }) {
  const { orgId } = useAuth();
  const [runs] = useAgentRuns(null, orgId);
  const t = today();
  const flight = programs.filter((p) => p.current_stage !== "launched");
  const late = flight.filter((p) => p.target_launch_date && String(p.target_launch_date).slice(0, 10) < t);
  const noDate = flight.filter((p) => !p.target_launch_date);
  const byId = Object.fromEntries(programs.map((p) => [p.id, p]));
  const review = (runs || []).filter((r) => r.kind.startsWith("source_") && r.status === "done" && byId[r.program_id]);
  const working = (runs || []).filter((r) => r.status === "running" && Date.now() - new Date(r.created_at) < STALE_MS && r.kind !== "plan" && byId[r.program_id]);
  const items = [
    ...review.slice(0, 3).map((r) => ({ key: r.id, tone: "teal", icon: "factory", text: <><b>{byId[r.program_id].name}</b>: {r.title.toLowerCase()} finished, {(r.result?.results || []).length} to review</>, cta: "Review", go: () => onOpen(byId[r.program_id]) })),
    ...working.slice(0, 2).map((r) => ({ key: r.id, tone: "blue", icon: "spark", text: <><b>{byId[r.program_id].name}</b>: {r.title.toLowerCase()} running ({elapsed(r.created_at)})</>, cta: "Open", go: () => onOpen(byId[r.program_id]) })),
    late.length ? { key: "late", tone: "coral", icon: "cal", text: <><b>{late.length} program{late.length > 1 ? "s" : ""}</b> past their target launch date, oldest {late.slice().sort((a, b) => String(a.target_launch_date).localeCompare(String(b.target_launch_date)))[0].name}</>, cta: "Re-plan oldest", go: () => onOpen(late.slice().sort((a, b) => String(a.target_launch_date).localeCompare(String(b.target_launch_date)))[0]) } : null,
    noDate.length ? { key: "nodate", tone: "amber", icon: "cal", text: <><b>{noDate.length}</b> in flight with no target date</>, cta: "Open", go: () => onOpen(noDate[0]) } : null,
  ].filter(Boolean);
  return <div className="plm-brief" style={{ margin: "12px 24px 0", border: "1px solid var(--line)", borderRadius: 14, background: "var(--surface)", padding: "12px 16px", display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
    <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "0 0 auto" }}><Icon name="spark" size={18} style={{ color: "var(--accent)" }} /><b style={{ fontSize: 14 }}>Copilot</b></div>
    <div style={{ flex: "1 1 420px", minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
      {!items.length ? <span style={{ fontSize: 13, color: "var(--ink3)" }}>Nothing needs you across the portfolio right now.</span> : items.map((x) => <div key={x.key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, minHeight: 30 }}>
        <Icon name={x.icon} size={14} style={{ color: `var(--${x.tone === "teal" ? "accent" : x.tone === "blue" ? "accent" : x.tone})`, flex: "none" }} />
        <span style={{ flex: 1, minWidth: 0 }}>{x.text}</span>
        <button className="hw-btn ghost sm" onClick={x.go}>{x.cta}</button>
      </div>)}
    </div>
    <button className="hw-btn" onClick={onNew}><Icon name="spark" size={14} />Describe a new product</button>
  </div>;
}
