"use client";
// PLM → Dashboard → Portfolio: every program with its stage, launch date, task
// progress from its project, the OKR it serves and its launch tags. This is what
// the old Launches page showed, kept next to the rest of PLM.
import { useState, useEffect, useMemo, useCallback } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callWork } from "../lib/rdAdvisor";
import { Icon, Chip, Seg } from "./work/ui";

const TAG_COLORS = ["#3b82f6", "#8b5cf6", "#ec4899", "#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4"];
const done = (t) => t.status === "done" || t.status === "cancelled";
const fmtD = (d) => (d ? new Date(String(d).slice(0, 10) + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }) : "—");

export default function PLMPortfolio({ programs, stages, onOpen, navigateToProject, onChanged }) {
  const { orgId } = useAuth();
  const [d, setD] = useState(null); const [tick, setTick] = useState(0); const [show, setShow] = useState("flight");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null); const [tagFor, setTagFor] = useState(null); const [newTag, setNewTag] = useState("");
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const SM = useMemo(() => Object.fromEntries(stages.map((s) => [s.key, s])), [stages]);
  useEffect(() => {
    if (!orgId) return; let alive = true;
    (async () => {
      const ids = programs.map((p) => p.id);
      const { data: projects } = ids.length ? await supabase.from("projects").select("id,name,plm_program_id,objective_id").in("plm_program_id", ids).is("deleted_at", null) : { data: [] };
      const pids = (projects || []).map((p) => p.id);
      const [tasks, objs, tags, assigns] = await Promise.all([
        pids.length ? supabase.from("tasks").select("id,project_id,status,due_date").in("project_id", pids).is("parent_task_id", null).is("deleted_at", null) : { data: [] },
        supabase.from("objectives").select("id,title").eq("org_id", orgId).is("deleted_at", null).order("title"),
        supabase.from("launch_tags").select("*").eq("org_id", orgId).order("sort_order"),
        supabase.from("launch_tag_assignments").select("*"),
      ]);
      if (alive) setD({ projects: projects || [], tasks: tasks.data || [], objectives: objs.data || [], tags: tags.data || [], assigns: assigns.data || [] });
    })();
    return () => { alive = false; };
  }, [orgId, programs, tick]);

  const rows = useMemo(() => {
    if (!d) return [];
    const t0 = new Date().toISOString().slice(0, 10);
    return programs.filter((p) => (show === "all" ? true : show === "launched" ? p.current_stage === "launched" : p.current_stage !== "launched"))
      .map((p) => {
        const prj = d.projects.filter((x) => x.plm_program_id === p.id); const ts = d.tasks.filter((t) => prj.some((x) => x.id === t.project_id));
        return { p, prj, total: ts.length, done: ts.filter(done).length, overdue: ts.filter((t) => !done(t) && t.due_date && String(t.due_date).slice(0, 10) < t0).length,
          tags: d.assigns.filter((a) => a.program_id === p.id).map((a) => d.tags.find((t) => t.id === a.tag_id)).filter(Boolean) };
      })
      .sort((a, b) => String(a.p.target_launch_date || "9999").localeCompare(String(b.p.target_launch_date || "9999")));
  }, [d, programs, show]);
  const missing = programs.filter((p) => p.current_stage !== "launched" && d && !d.projects.some((x) => x.plm_program_id === p.id));

  const setObjective = async (r, objective_id) => {
    await supabase.from("plm_programs").update({ objective_id: objective_id || null }).eq("id", r.p.id);
    for (const x of r.prj) await supabase.from("projects").update({ objective_id: objective_id || null }).eq("id", x.id);
    r.p.objective_id = objective_id || null; reload();
  };
  const setPriority = async (r, priority) => { await supabase.from("plm_programs").update({ priority }).eq("id", r.p.id); r.p.priority = priority; onChanged?.(r.p); reload(); };
  const toggleTag = async (programId, tagId) => {
    const ex = d.assigns.find((a) => a.program_id === programId && a.tag_id === tagId);
    if (ex) await supabase.from("launch_tag_assignments").delete().eq("id", ex.id);
    else await supabase.from("launch_tag_assignments").insert({ program_id: programId, tag_id: tagId });
    reload();
  };
  const createTag = async (programId) => {
    if (!newTag.trim()) return;
    const { data } = await supabase.from("launch_tags").insert({ org_id: orgId, name: newTag.trim(), color: TAG_COLORS[d.tags.length % TAG_COLORS.length], sort_order: d.tags.length + 1 }).select().single();
    setNewTag(""); if (data) await toggleTag(programId, data.id); else reload();
  };
  const backfill = async () => { setBusy(true); setMsg(null); const r = await callWork({ action: "backfill" }); setBusy(false); setMsg(r.success ? `Set up ${r.created} program plan${r.created === 1 ? "" : "s"}.` : r.error); reload(); };

  return <div className="plm-panel" style={{ padding: 0, overflow: "hidden" }}><style>{PF_CSS}</style>
    <div className="pf-h"><div className="plm-h4" style={{ margin: 0 }}>Portfolio</div><span className="pf-muted">Stage, launch date, task progress, OKR and tags for each program</span><span style={{ flex: 1 }} />
      {missing.length > 0 && <button className="hw-btn sm" disabled={busy} onClick={backfill}><Icon name="list" size={13} />{busy ? "Setting up…" : `Set up plans for ${missing.length} program${missing.length === 1 ? "" : "s"} without one`}</button>}
      <Seg value={show} options={[["flight", "In flight"], ["launched", "Launched"], ["all", "All"]]} onChange={setShow} /></div>
    {msg && <div className="pf-msg">{msg}</div>}
    {!d ? <div className="pf-muted" style={{ padding: 16 }}>Loading…</div> : <div className="pf-scroll"><table className="pf">
      <thead><tr><th>Program</th><th>Priority</th><th>Stage</th><th>Target launch</th><th>Tasks</th><th>OKR</th><th>Tags</th><th /></tr></thead>
      <tbody>{rows.map((r) => { const st = SM[r.p.current_stage] || {}; const pct = r.total ? Math.round((r.done / r.total) * 100) : 0; const late = r.p.target_launch_date && r.p.current_stage !== "launched" && String(r.p.target_launch_date).slice(0, 10) < new Date().toISOString().slice(0, 10);
        return <tr key={r.p.id}>
          <td><button className="pf-name" onClick={() => onOpen(r.p)}>{r.p.name}</button></td>
          <td><select className="pf-sel" style={{ width: 96 }} value={r.p.priority || "medium"} onChange={(e) => setPriority(r, e.target.value)}>{["critical", "high", "medium", "low"].map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}</select></td>
          <td><span className="pf-stage"><i style={{ background: st.color }} />{st.label || r.p.current_stage}</span></td>
          <td className={late ? "pf-late" : ""}>{fmtD(r.p.target_launch_date)}</td>
          <td>{r.total ? <div className="pf-prog"><div className="pf-bar"><i style={{ width: pct + "%" }} /></div><span>{r.done}/{r.total}</span>{r.overdue > 0 && <Chip t="coral">{r.overdue} late</Chip>}</div> : <span className="pf-muted">No tasks</span>}</td>
          <td><select className="pf-sel" value={r.p.objective_id || ""} onChange={(e) => setObjective(r, e.target.value)}><option value="">— None —</option>{d.objectives.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></td>
          <td><div className="pf-tags">{r.tags.map((t) => <span key={t.id} className="pf-tag" style={{ "--c": t.color || "#64748b" }}>{t.name}</span>)}
            <button className="pf-tag add" onClick={() => setTagFor(tagFor === r.p.id ? null : r.p.id)}>{tagFor === r.p.id ? "Done" : "+ Tag"}</button></div>
            {tagFor === r.p.id && <div className="pf-tagpick">{d.tags.map((t) => { const on = r.tags.some((x) => x.id === t.id); return <button key={t.id} className={"pf-tag" + (on ? "" : " off")} style={{ "--c": t.color || "#64748b" }} onClick={() => toggleTag(r.p.id, t.id)}>{on ? "✓ " : ""}{t.name}</button>; })}
              <form onSubmit={(e) => { e.preventDefault(); createTag(r.p.id); }}><input value={newTag} onChange={(e) => setNewTag(e.target.value)} placeholder="New tag" /></form></div>}</td>
          <td>{r.prj[0] && navigateToProject ? <button className="hw-btn ghost sm" onClick={() => navigateToProject(r.prj[0].id)} title="Open the program's project">Project</button> : null}</td>
        </tr>; })}
        {!rows.length && <tr><td colSpan={8} className="pf-muted" style={{ padding: 16 }}>No programs here.</td></tr>}</tbody>
    </table></div>}
  </div>;
}

const PF_CSS = `
.pf-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px 16px 10px}
.pf-muted{font-size:12.5px;color:var(--ink3)}.pf-msg{margin:0 16px 8px;font-size:12.5px;color:var(--ink2);background:var(--surface2,#f6f7f9);padding:7px 10px;border-radius:8px}
.pf-scroll{overflow-x:auto}
.pf{width:100%;border-collapse:collapse;font-size:13px;min-width:860px}
.pf th{text-align:left;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--ink3);padding:8px 12px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.pf td{padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:middle}
.pf-name{background:none;border:none;padding:0;font:inherit;font-weight:600;color:var(--ink);cursor:pointer;text-align:left}.pf-name:hover{color:var(--accent-ink)}
.pf-stage{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.pf-stage i{width:8px;height:8px;border-radius:4px}
.pf-late{color:var(--coral);font-weight:600}
.pf-prog{display:flex;align-items:center;gap:8px;white-space:nowrap}.pf-prog span{font-size:12px;color:var(--ink2);font-variant-numeric:tabular-nums}
.pf-bar{width:80px;height:6px;border-radius:3px;background:var(--line);overflow:hidden}.pf-bar i{display:block;height:100%;background:var(--green)}
.pf-sel{height:28px;max-width:200px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--ink2);font:inherit;font-size:12px;padding:0 6px}
.pf-tags,.pf-tagpick{display:flex;flex-wrap:wrap;gap:4px;align-items:center}.pf-tagpick{margin-top:6px}
.pf-tag{display:inline-flex;align-items:center;font:inherit;font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:10px;border:1px solid color-mix(in srgb,var(--c) 40%,transparent);background:color-mix(in srgb,var(--c) 14%,transparent);color:var(--c);cursor:pointer}
.pf-tag.off{opacity:.55}.pf-tag.add{--c:var(--ink3);background:none;border-style:dashed}
.pf-tagpick input{height:24px;width:110px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--ink);font:inherit;font-size:12px;padding:0 6px}
`;
