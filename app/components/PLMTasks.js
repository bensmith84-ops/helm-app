"use client";
// PLM program → Tasks: the program's work, kept in its linked project so it shows
// up in everyone's My Tasks and Projects. Sections are the PLM stages; the current
// stage is open. Copilot, gate reviews, artwork reviews, issues and failed tests
// suggest tasks here, and a person accepts or dismisses each one.
import { useState, useEffect, useMemo, useCallback } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callWork } from "../lib/rdAdvisor";
import { Icon, Chip, Modal, Avatar } from "./work/ui";

export const PLM_STAGES = [["ideation", "Ideation"], ["concept", "Concept"], ["feasibility", "Feasibility"], ["development", "Development"], ["optimization", "Optimization"], ["validation", "Validation"], ["scale_up", "Scale-Up"], ["regulatory", "Regulatory"], ["launch_ready", "Launch Ready"], ["launched", "Launched"]];
const STAGE_LABEL = Object.fromEntries(PLM_STAGES);
export const ROLES = { product: "Product lead", formulation: "Formulation / R&D", sourcing: "Sourcing & supply", quality: "Quality", regulatory: "Regulatory & claims", packaging: "Packaging & design", marketing: "Marketing", finance: "Finance", ops: "Operations & fulfilment", ecommerce: "E-commerce & Amazon", cx: "Customer Delight" };
const SOURCE = { ai: ["Copilot", "violet"], copilot: ["Copilot", "violet"], gate: ["Gate review", "amber"], packaging: ["Packaging", "blue"], issue: ["Issue", "coral"], test: ["Failed test", "coral"], manual: ["Added", "slate"] };
const PRI = [["urgent", "Urgent"], ["high", "High"], ["medium", "Medium"], ["low", "Low"], ["none", "None"]];
const PRI_TONE = { urgent: "coral", high: "amber", medium: "blue", low: "slate", none: "slate" };
const done = (t) => t.status === "done" || t.status === "cancelled";
const todayYmd = () => new Date().toISOString().slice(0, 10);
const fmtD = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
const pname = (p) => p?.display_name || p?.email || "";
// A task's stage: its section name, or the stage it was created for.
export const taskStage = (t, sections) => {
  const sec = sections.find((s) => s.id === t.section_id);
  const byName = sec && PLM_STAGES.find(([, l]) => l.toLowerCase() === String(sec.name).trim().toLowerCase());
  return byName ? byName[0] : t.metadata?.plm_stage || null;
};

export function useProgramWork(program, { autoCreate = true } = {}) {
  const { orgId } = useAuth();
  const [d, setD] = useState(null); const [tick, setTick] = useState(0); const [err, setErr] = useState(null);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!orgId || !program?.id) return; let alive = true;
    (async () => {
      let { data: projects } = await supabase.from("projects").select("id,name,metadata,created_at").eq("plm_program_id", program.id).is("deleted_at", null).order("created_at");
      if (!projects?.length && autoCreate) {
        if (alive) setD((x) => x || { creating: true });
        const r = await callWork({ action: "ensure_project", program_id: program.id });
        if (!r.success) { if (alive) { setErr(r.error || "Couldn't set up this program's plan."); setD({ projects: [], sections: [], tasks: [], suggestions: [], people: {}, owners: {} }); } return; }
        ({ data: projects } = await supabase.from("projects").select("id,name,metadata,created_at").eq("plm_program_id", program.id).is("deleted_at", null).order("created_at"));
      }
      const ids = (projects || []).map((p) => p.id);
      const [sec, tasks, sugg, people, owners] = await Promise.all([
        ids.length ? supabase.from("sections").select("id,name,project_id,sort_order").in("project_id", ids) : { data: [] },
        ids.length ? supabase.from("tasks").select("id,title,description,status,priority,due_date,assignee_id,section_id,project_id,metadata,completed_at,sort_order,created_at").in("project_id", ids).is("parent_task_id", null).is("deleted_at", null) : { data: [] },
        supabase.from("plm_task_suggestions").select("*").eq("program_id", program.id).eq("status", "pending").order("created_at"),
        supabase.from("profiles").select("id,display_name,email,avatar_url").eq("org_id", orgId),
        supabase.from("plm_role_owners").select("role,user_id").eq("org_id", orgId),
      ]);
      if (!alive) return;
      setErr(null);
      setD({ projects: projects || [], sections: sec.data || [], tasks: tasks.data || [], suggestions: sugg.data || [],
        people: Object.fromEntries((people.data || []).map((p) => [p.id, p])), owners: Object.fromEntries((owners.data || []).map((o) => [o.role, o.user_id])) });
    })();
    return () => { alive = false; };
  }, [orgId, program?.id, tick, autoCreate]);
  return [d, reload, err];
}

export default function PLMTasks({ program, navigateTo, navigateToProject, onCounts, onProgramChange }) {
  const { orgId, user } = useAuth();
  const [d, reload, err] = useProgramWork(program);
  const [showDone, setShowDone] = useState(false); const [open, setOpen] = useState(() => new Set([program.current_stage, "other"]));
  const [aiBusy, setAiBusy] = useState(false); const [msg, setMsg] = useState(null); const [ownersOpen, setOwnersOpen] = useState(false); const [tplBusy, setTplBusy] = useState(false);
  // Refresh suggestions from artwork, issues and tests each time the tab opens.
  useEffect(() => { let alive = true; callWork({ action: "scan", program_id: program.id }).then((r) => { if (alive && r.success && r.added) reload(); }); return () => { alive = false; }; }, [program.id, reload]);

  const groups = useMemo(() => {
    if (!d?.tasks) return [];
    const m = new Map(PLM_STAGES.map(([k, l]) => [k, { key: k, label: l, tasks: [] }]));
    const other = { key: "other", label: "Not filed under a stage", tasks: [] };
    for (const t of d.tasks) { const st = taskStage(t, d.sections); (m.get(st) || other).tasks.push(t); }
    const list = [...m.values(), other].filter((g) => g.tasks.length || g.key === program.current_stage);
    for (const g of list) g.tasks.sort((a, b) => (done(a) - done(b)) || String(a.due_date || "9999").localeCompare(String(b.due_date || "9999")) || (a.sort_order || 0) - (b.sort_order || 0));
    return list;
  }, [d, program.current_stage]);
  const stats = useMemo(() => {
    const all = d?.tasks || []; const t0 = todayYmd();
    return { total: all.length, done: all.filter(done).length, overdue: all.filter((t) => !done(t) && t.due_date && String(t.due_date).slice(0, 10) < t0).length, unassigned: all.filter((t) => !done(t) && !t.assignee_id).length };
  }, [d]);
  useEffect(() => { onCounts?.(stats.total - stats.done); }, [stats, onCounts]);

  if (!d || d.creating) return <div className="pt"><style>{PT_CSS}</style><div className="pt-empty">{d?.creating ? `Setting up the plan for ${program.name}: a project with a section per stage and the standard checklist…` : "Loading tasks…"}</div></div>;
  const primary = d.projects[0];
  const patch = async (t, p) => {
    const extra = p.status ? { completed_at: p.status === "done" ? new Date().toISOString() : null } : {};
    await supabase.from("tasks").update({ ...p, ...extra }).eq("id", t.id); reload();
  };
  const addTask = async (stage, title) => {
    if (!primary || !title.trim()) return;
    let sec = d.sections.find((s) => s.project_id === primary.id && s.name.toLowerCase() === (STAGE_LABEL[stage] || "").toLowerCase());
    if (!sec && STAGE_LABEL[stage]) { const r = await supabase.from("sections").insert({ org_id: orgId, project_id: primary.id, name: STAGE_LABEL[stage], sort_order: PLM_STAGES.findIndex(([k]) => k === stage) }).select().single(); sec = r.data; }
    await supabase.from("tasks").insert({ org_id: orgId, project_id: primary.id, section_id: sec?.id || null, title: title.trim(), description: "", status: "todo", priority: "medium", created_by: user?.id || null, metadata: { plm_stage: stage, plm_source: "manual" } });
    reload();
  };
  const askAi = async () => { setAiBusy(true); setMsg(null); const r = await callWork({ action: "suggest_ai", program_id: program.id }); setAiBusy(false); setMsg(r.success ? (r.added ? `Copilot suggested ${r.added} task${r.added === 1 ? "" : "s"}.` : "Copilot found nothing new to add.") : r.error); reload(); };
  const applyTemplate = async () => { setTplBusy(true); const r = await callWork({ action: "ensure_project", program_id: program.id, apply_template: true }); setTplBusy(false); setMsg(r.success ? `Added ${r.tasks} checklist task${r.tasks === 1 ? "" : "s"}.` : r.error); reload(); };
  // The plan should finish before launch. If open tasks run past the target, offer to fit
  // the checklist dates before launch or move launch to after the plan.
  const launch = program.target_launch_date ? String(program.target_launch_date).slice(0, 10) : null;
  const planEnd = (d.tasks || []).filter((t) => !done(t) && t.due_date).map((t) => String(t.due_date).slice(0, 10)).sort().pop() || null;
  const late = launch && planEnd && planEnd >= launch ? Math.round((new Date(planEnd) - new Date(launch)) / 864e5) : null;
  const [planBusy, setPlanBusy] = useState(false);
  const replan = async (mode) => {
    setPlanBusy(true); setMsg(null);
    const r = await callWork({ action: "replan", program_id: program.id, mode });
    setPlanBusy(false);
    if (!r.success) { setMsg(r.error); return; }
    if (mode === "move_launch") { onProgramChange?.({ ...program, target_launch_date: r.target_launch_date }); setMsg(`Target launch moved to ${fmtD(r.target_launch_date)}, ${new Date(r.target_launch_date).getFullYear()}.`); }
    else setMsg(`Moved ${r.updated} checklist task${r.updated === 1 ? "" : "s"} so every stage finishes before launch.${r.compressed ? ` That's ${Math.round(r.days / 7)} weeks for the remaining stages; a typical run is about ${Math.round(r.typical / 7)} weeks, so check the dates with each owner.` : ""} Dates you or Copilot set weren't changed.`);
    reload();
  };
  const openTask = (t) => navigateTo?.("projects", t.id);
  const pct = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;

  return <div className="pt"><style>{PT_CSS}</style>
    <div className="pt-top">
      <div className="pt-sum">
        <div><b>{stats.done}/{stats.total}</b><span>done</span></div>
        <div className="pt-bar"><i style={{ width: pct + "%" }} /></div>
        {stats.overdue > 0 && <Chip t="coral">{stats.overdue} overdue</Chip>}
        {stats.unassigned > 0 && <Chip t="amber">{stats.unassigned} unassigned</Chip>}
      </div>
      <span style={{ flex: 1 }} />
      <button className="hw-btn ghost sm" onClick={() => setOwnersOpen(true)}><Icon name="users" size={14} />Default owners</button>
      {primary && !primary.metadata?.plm_template && <button className="hw-btn sm" disabled={tplBusy} onClick={applyTemplate}><Icon name="list" size={14} />{tplBusy ? "Adding…" : "Add the stage checklist"}</button>}
      {primary && navigateToProject && <button className="hw-btn sm" onClick={() => navigateToProject(primary.id)}><Icon name="arrowR" size={14} />Open in Projects</button>}
    </div>
    {late != null && <div className="pt-err" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <span style={{ flex: 1, minWidth: 220 }}>The plan runs past launch: open tasks are due until {fmtD(planEnd)}, {late === 0 ? "the launch day itself" : `${late} day${late === 1 ? "" : "s"} after the ${fmtD(launch)} launch`}.</span>
      <button className="hw-btn sm" disabled={planBusy} onClick={() => replan("fit")}>{planBusy ? "Working…" : `Fit the plan before ${fmtD(launch)}`}</button>
      <button className="hw-btn sm" disabled={planBusy} onClick={() => replan("move_launch")}>Move launch after the plan</button>
    </div>}
    {err && <div className="pt-err">{err}</div>}
    {msg && <div className="pt-msg">{msg}</div>}

    <Suggestions program={program} list={d.suggestions} people={d.people} owners={d.owners} onDone={reload} aiBusy={aiBusy} onAskAi={askAi} />

    <div className="pt-row-h"><b>Plan by stage</b><span style={{ flex: 1 }} /><label className="pt-chk"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />Show completed</label></div>
    {!d.projects.length && <div className="pt-empty">This program has no project yet.</div>}
    {groups.map((g) => {
      const isCur = g.key === program.current_stage; const isOpen = open.has(g.key);
      const left = g.tasks.filter((t) => !done(t)); const shown = showDone ? g.tasks : left;
      const ix = PLM_STAGES.findIndex(([k]) => k === g.key); const past = ix >= 0 && ix < PLM_STAGES.findIndex(([k]) => k === program.current_stage);
      return <div key={g.key} className={"pt-sec" + (isCur ? " cur" : "")}>
        <button className="pt-sec-h" onClick={() => setOpen((s) => { const n = new Set(s); n.has(g.key) ? n.delete(g.key) : n.add(g.key); return n; })}>
          <Icon name={isOpen ? "chevD" : "chevR"} size={14} /><b>{g.label}</b>{isCur && <Chip t="blue">Current stage</Chip>}
          <span className="pt-sec-n">{g.tasks.length - left.length}/{g.tasks.length}</span>
          {past && left.length > 0 && <Chip t="amber">{left.length} left over</Chip>}
        </button>
        {isOpen && <div className="pt-sec-b">
          {!shown.length && <div className="pt-none">{g.tasks.length ? "All done." : "No tasks in this stage yet."}</div>}
          {shown.map((t) => <TaskRow key={t.id} t={t} people={d.people} onPatch={patch} onOpen={openTask} />)}
          {primary && g.key !== "other" && <AddRow onAdd={(title) => addTask(g.key, title)} />}
        </div>}
      </div>;
    })}
    {ownersOpen && <OwnersModal orgId={orgId} people={d.people} owners={d.owners} onClose={() => setOwnersOpen(false)} onSaved={reload} />}
  </div>;
}

function TaskRow({ t, people, onPatch, onOpen }) {
  const late = !done(t) && t.due_date && String(t.due_date).slice(0, 10) < todayYmd();
  const role = t.metadata?.plm_role;
  return <div className={"pt-task" + (done(t) ? " done" : "")}>
    <button className={"pt-check" + (done(t) ? " on" : "")} aria-label={done(t) ? "Mark not done" : "Mark done"} onClick={() => onPatch(t, { status: done(t) ? "todo" : "done" })}>{done(t) && <Icon name="check" size={12} sw={2.6} />}</button>
    <div className="pt-title">
      <button className="pt-t" onClick={() => onOpen(t)} title="Open the task">{t.metadata?.is_milestone && <Icon name="diamond" size={12} />}{t.title}</button>
      {role && <small>{ROLES[role] || role}{t.metadata?.plm_source && t.metadata.plm_source !== "manual" && SOURCE[t.metadata.plm_source] ? ` · from ${SOURCE[t.metadata.plm_source][0]}` : ""}</small>}
    </div>
    <select className="pt-sel" value={t.assignee_id || ""} onChange={(e) => onPatch(t, { assignee_id: e.target.value || null })} title="Assignee">
      <option value="">Unassigned</option>{Object.values(people).sort((a, b) => pname(a).localeCompare(pname(b))).map((p) => <option key={p.id} value={p.id}>{pname(p)}</option>)}</select>
    <input className={"pt-date" + (late ? " late" : "")} type="date" value={t.due_date ? String(t.due_date).slice(0, 10) : ""} onChange={(e) => onPatch(t, { due_date: e.target.value || null })} title="Due date" />
    <select className="pt-sel pri" value={t.priority || "none"} onChange={(e) => onPatch(t, { priority: e.target.value })} title="Priority" data-tone={PRI_TONE[t.priority || "none"]}>{PRI.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
  </div>;
}

function AddRow({ onAdd }) {
  const [v, setV] = useState("");
  return <form className="pt-add" onSubmit={(e) => { e.preventDefault(); onAdd(v); setV(""); }}>
    <Icon name="plus" size={13} /><input value={v} onChange={(e) => setV(e.target.value)} placeholder="Add a task…" />
    {v.trim() && <button className="hw-btn sm" type="submit">Add</button>}
  </form>;
}

function Suggestions({ program, list, people, owners, onDone, aiBusy, onAskAi }) {
  const [edits, setEdits] = useState({}); const [busy, setBusy] = useState(false);
  const ed = (id, k, v) => setEdits((e) => ({ ...e, [id]: { ...(e[id] || {}), [k]: v } }));
  const val = (s, k) => (edits[s.id] && k in edits[s.id] ? edits[s.id][k] : k === "assignee_id" ? s.assignee_id || owners[s.role] || "" : s[k] || "");
  const accept = async (ids) => {
    setBusy(true);
    const e = Object.fromEntries(ids.map((id) => { const s = list.find((x) => x.id === id); return [id, { assignee_id: val(s, "assignee_id") || null, due_date: val(s, "due_date") || null, priority: val(s, "priority") || s.priority }]; }));
    await callWork({ action: "accept", ids, edits: e }); setBusy(false); onDone();
  };
  const dismiss = async (ids) => { setBusy(true); await callWork({ action: "dismiss", ids }); setBusy(false); onDone(); };
  return <div className="pt-sugg">
    <div className="pt-row-h"><Icon name="spark" size={15} /><b>Suggested tasks</b><span className="pt-muted">{list.length ? `${list.length} waiting for a decision` : "Nothing waiting"}</span><span style={{ flex: 1 }} />
      {list.length > 1 && <button className="hw-btn ghost sm" disabled={busy} onClick={() => accept(list.map((s) => s.id))}>Accept all</button>}
      <button className="hw-btn sm" disabled={aiBusy} onClick={onAskAi}><Icon name="spark" size={13} />{aiBusy ? "Copilot is reading the program…" : "Ask Copilot for tasks"}</button></div>
    {!list.length ? <div className="pt-muted" style={{ padding: "2px 0 4px" }}>Copilot, gate reviews, artwork with changes requested, serious issues and failed tests suggest tasks here. Nothing becomes a task until someone accepts it.</div>
      : list.map((s) => { const [src, tone] = SOURCE[s.source] || [s.source, "slate"]; return <div key={s.id} className="pt-sg">
        <div className="pt-sg-m"><div className="pt-sg-h"><Chip t={tone}>{src}</Chip><b>{s.title}</b></div>
          {(s.description || s.why) && <small>{[s.description, s.why].filter(Boolean).join(" · ")}</small>}
          <div className="pt-sg-f"><span>{ROLES[s.role] || "—"}</span><span>· {STAGE_LABEL[s.stage] || STAGE_LABEL[program.current_stage]}</span></div></div>
        <select className="pt-sel" value={val(s, "assignee_id")} onChange={(e) => ed(s.id, "assignee_id", e.target.value)}><option value="">Unassigned</option>{Object.values(people).sort((a, b) => pname(a).localeCompare(pname(b))).map((p) => <option key={p.id} value={p.id}>{pname(p)}</option>)}</select>
        <input className="pt-date" type="date" value={val(s, "due_date") ? String(val(s, "due_date")).slice(0, 10) : ""} onChange={(e) => ed(s.id, "due_date", e.target.value)} />
        <div className="pt-sg-a"><button className="hw-btn ghost sm" disabled={busy} onClick={() => dismiss([s.id])}>Dismiss</button><button className="hw-btn primary sm" disabled={busy} onClick={() => accept([s.id])}><Icon name="check" size={13} />Accept</button></div>
      </div>; })}
  </div>;
}

export function OwnersModal({ orgId, people, owners, onClose, onSaved }) {
  const [v, setV] = useState(owners); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const set = Object.entries(v).filter(([, u]) => u).map(([role, user_id]) => ({ org_id: orgId, role, user_id, updated_at: new Date().toISOString() }));
    const cleared = Object.keys(ROLES).filter((r) => owners[r] && !v[r]);
    if (set.length) await supabase.from("plm_role_owners").upsert(set, { onConflict: "org_id,role" });
    if (cleared.length) await supabase.from("plm_role_owners").delete().eq("org_id", orgId).in("role", cleared);
    setBusy(false); onSaved(); onClose();
  };
  return <Modal title="Default owners by role" onClose={onClose} width={560} footer={<><span style={{ flex: 1 }} /><button className="hw-btn ghost" onClick={onClose}>Cancel</button><button className="hw-btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></>}>
    <p className="pt-muted" style={{ marginTop: 0 }}>Checklist tasks and accepted suggestions are assigned to these people. They apply to every program; anyone can reassign a task afterwards.</p>
    <div className="pt-owners">{Object.entries(ROLES).map(([k, l]) => <label key={k}><span>{l}</span>
      <select className="hw-input" value={v[k] || ""} onChange={(e) => setV((x) => ({ ...x, [k]: e.target.value || null }))}><option value="">— No default —</option>
        {Object.values(people).sort((a, b) => pname(a).localeCompare(pname(b))).map((p) => <option key={p.id} value={p.id}>{pname(p)}</option>)}</select></label>)}</div>
  </Modal>;
}

// Open tasks for one stage, for the gate review.
export function useStageTasks(program, stage) {
  const [d, reload] = useProgramWork(program, { autoCreate: false });
  return useMemo(() => {
    if (!d || d.creating) return null;
    const list = d.tasks.filter((t) => taskStage(t, d.sections) === stage);
    const left = list.filter((t) => !done(t));
    return { list, left, crit: left.filter((t) => ["urgent", "high"].includes(t.priority)), people: d.people, reload };
  }, [d, stage, reload]);
}
export function StageTasksCard({ stage, data, navigateTo, onOpenTab }) {
  if (!data) return null;
  const { list, left, people } = data;
  return <div className="pt-gate"><style>{PT_CSS}</style>
    <div className="pt-row-h"><b>Tasks in {STAGE_LABEL[stage] || stage}</b><span className="pt-muted">{list.length - left.length} of {list.length} done</span><span style={{ flex: 1 }} />{onOpenTab && <button className="hw-btn ghost sm" onClick={onOpenTab}>All tasks</button>}</div>
    {!list.length ? <div className="pt-muted">No tasks are filed under this stage.</div> : !left.length ? <div className="pt-muted">Every task in this stage is done.</div>
      : left.slice(0, 8).map((t) => <div key={t.id} className="pt-gtask"><Chip t={PRI_TONE[t.priority] || "slate"}>{PRI.find(([k]) => k === t.priority)?.[1] || "—"}</Chip>
        <button className="pt-t" onClick={() => navigateTo?.("projects", t.id)}>{t.title}</button>
        {t.assignee_id ? <Avatar person={people[t.assignee_id]} id={t.assignee_id} size={18} /> : <span className="pt-muted">Unassigned</span>}
        {t.due_date && <span className="pt-muted">{fmtD(t.due_date)}</span>}</div>)}
    {left.length > 8 && <div className="pt-muted">and {left.length - 8} more</div>}
  </div>;
}

export const PT_CSS = `
.pt{padding:18px 28px 36px;display:flex;flex-direction:column;gap:12px;max-width:1240px}
.pt-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pt-sum{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.pt-sum>div:first-child{display:flex;align-items:baseline;gap:5px}.pt-sum b{font-size:18px;font-variant-numeric:tabular-nums}.pt-sum span{font-size:12.5px;color:var(--ink3)}
.pt-bar{width:140px;height:6px;border-radius:3px;background:var(--line);overflow:hidden}.pt-bar i{display:block;height:100%;background:var(--green)}
.pt-empty{padding:28px;text-align:center;color:var(--ink3);font-size:13.5px;background:var(--surface);border:1px dashed var(--line);border-radius:14px}
.pt-err{font-size:12.5px;color:var(--coral)}.pt-msg{font-size:12.5px;color:var(--ink2);background:var(--surface2,#f6f7f9);padding:8px 10px;border-radius:8px}
.pt-muted{font-size:12.5px;color:var(--ink3)}
.pt-row-h{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.pt-row-h b{font-size:14px}
.pt-chk{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;color:var(--ink2);cursor:pointer}
.pt-sugg{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.pt-sg{display:grid;grid-template-columns:minmax(0,1fr) 170px 140px auto;gap:8px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.pt-sg-m{min-width:0;display:flex;flex-direction:column;gap:3px}.pt-sg-h{display:flex;align-items:center;gap:8px;min-width:0}.pt-sg-h b{font-size:13.5px;font-weight:600}
.pt-sg-m small{font-size:12px;color:var(--ink2);line-height:1.45}.pt-sg-f{font-size:11.5px;color:var(--ink3);display:flex;gap:4px}
.pt-sg-a{display:flex;gap:6px}
.pt-sec{background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden}.pt-sec.cur{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.pt-sec-h{display:flex;align-items:center;gap:8px;width:100%;padding:10px 12px;background:none;border:none;font:inherit;color:var(--ink);cursor:pointer;text-align:left}.pt-sec-h b{font-size:13.5px}
.pt-sec-n{margin-left:auto;font-size:12px;color:var(--ink3);font-variant-numeric:tabular-nums}
.pt-sec-b{border-top:1px solid var(--line);padding:4px 8px 8px}
.pt-none{font-size:12.5px;color:var(--ink3);padding:8px 6px}
.pt-task{display:grid;grid-template-columns:22px minmax(0,1fr) 160px 132px 96px;gap:8px;align-items:center;padding:6px 4px;border-bottom:1px solid var(--line)}
.pt-task.done .pt-t{color:var(--ink3);text-decoration:line-through}
.pt-check{width:18px;height:18px;border-radius:9px;border:1.5px solid var(--ink4);background:var(--surface);display:flex;align-items:center;justify-content:center;cursor:pointer;color:#fff;padding:0}.pt-check.on{background:var(--green);border-color:var(--green)}
.pt-title{min-width:0;display:flex;flex-direction:column}.pt-title small{font-size:11.5px;color:var(--ink3)}
.pt-t{background:none;border:none;padding:0;font:inherit;font-size:13px;color:var(--ink);text-align:left;cursor:pointer;display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden;text-overflow:ellipsis}.pt-t:hover{color:var(--accent-ink)}
.pt-sel,.pt-date{height:28px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--ink2);font:inherit;font-size:12px;padding:0 6px;min-width:0;width:100%}
.pt-date.late{color:var(--coral);border-color:var(--coral)}
.pt-sel.pri[data-tone=coral]{color:var(--coral)}.pt-sel.pri[data-tone=amber]{color:var(--amber)}
.pt-add{display:flex;align-items:center;gap:6px;padding:6px 4px;color:var(--ink3)}.pt-add input{flex:1;border:none;background:none;font:inherit;font-size:13px;color:var(--ink);outline:none;min-width:0}
.pt-owners{display:grid;grid-template-columns:1fr 1fr;gap:10px}.pt-owners label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink2);font-weight:500}
.pt-gate{display:flex;flex-direction:column;gap:6px}
.pt-gtask{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--line)}.pt-gtask .pt-t{flex:1}
@media (max-width:860px){.pt{padding:14px 16px 28px}.pt-task{grid-template-columns:22px minmax(0,1fr) 120px}.pt-task .pt-date,.pt-task .pri{display:none}.pt-sg{grid-template-columns:1fr}.pt-owners{grid-template-columns:1fr}}
`;
