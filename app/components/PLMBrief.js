"use client";
// Program brief editor: the AI writes a first draft of the team share-out from the
// program's data; people edit any part of it here, save it, and export it as a PDF.
// Saved versions are plm_agent_runs rows (kind program_brief); the newest one is used.
import { useState, useEffect } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callWork } from "../lib/rdAdvisor";
import { Icon, Modal } from "./work/ui";

const TEXT = [["headline", "Headline", "One sentence: what we're going to do and why it matters.", 2], ["what", "What we're making", "", 4], ["why", "Why now", "", 4], ["who_for", "Who it's for", "", 2]];
const LISTS = [
  ["how_we_win", "How we win", [["point", "Point", 3], ["evidence", "Evidence", 4]]],
  ["success", "What success looks like", null],
  ["next_steps", "Next steps", [["step", "Step", 4], ["owner_role", "Owner", 2], ["by", "By", 1.4]]],
  ["risks", "Risks", [["risk", "Risk", 3], ["mitigation", "How we handle it", 4]]],
  ["asks", "What we need from the team", null],
  ["open_questions", "Still to decide", null],
];
const CSS = `.pb-ed{display:flex;flex-direction:column;gap:14px}.pb-ed label{display:block}.pb-ed label>span{display:block;font-size:12px;font-weight:650;color:var(--ink2);margin-bottom:4px}
.pb-ed textarea{width:100%;resize:vertical;font:inherit;font-size:13px;line-height:1.5;padding:8px 10px;border:1px solid var(--line2);border-radius:8px;background:var(--bg);color:var(--ink)}
.pb-ed input{width:100%;font:inherit;font-size:13px;padding:6px 8px;border:1px solid var(--line2);border-radius:7px;background:var(--bg);color:var(--ink);min-width:0}
.pb-sec{border-top:1px solid var(--line);padding-top:12px}.pb-sec h4{margin:0 0 8px;font-size:12.5px;font-weight:700;display:flex;align-items:center;gap:8px}
.pb-row{display:flex;gap:6px;align-items:flex-start;margin-bottom:6px}.pb-row .x{flex:none;background:none;border:none;color:var(--ink3);cursor:pointer;padding:6px}.pb-row .x:hover{color:var(--coral)}
.pb-add{background:none;border:none;color:var(--accent);font:inherit;font-size:12.5px;cursor:pointer;padding:2px 0}
.pb-note{font-size:12.5px;color:var(--ink3);background:var(--slate-soft);border-radius:8px;padding:8px 10px}.pb-note.warn{background:var(--amber-soft);color:var(--ink)}`;

const blank = (fields) => (fields ? Object.fromEntries(fields.map(([k]) => [k, ""])) : "");
const clean = (b) => {
  const out = { ...b };
  for (const [k, , fields] of LISTS) out[k] = (b[k] || []).filter((x) => (fields ? Object.values(x || {}).some((v) => String(v || "").trim()) : String(x || "").trim()));
  return out;
};

export default function ProgramBriefModal({ program, onClose, onExport }) {
  const { orgId, user } = useAuth();
  const [b, setB] = useState(null); const [at, setAt] = useState(null); const [edited, setEdited] = useState(false);
  const [busy, setBusy] = useState(null); const [err, setErr] = useState(null); const [dirty, setDirty] = useState(false);

  const write = async () => {
    setBusy("ai"); setErr(null);
    const r = await callWork({ action: "brief", program_id: program.id });
    setBusy(null);
    if (!r.success) { setErr(r.error || "The draft didn't finish. Try again."); return; }
    setB(r.result); setAt(r.finished_at); setEdited(false); setDirty(false);
  };
  useEffect(() => {
    let alive = true;
    (async () => {
      const { data } = await supabase.from("plm_agent_runs").select("result,finished_at,input").eq("program_id", program.id).eq("kind", "program_brief").eq("status", "done").order("created_at", { ascending: false }).limit(1);
      if (!alive) return;
      if (data?.[0]?.result) { setB(data[0].result); setAt(data[0].finished_at); setEdited(!!data[0].input?.edited); }
      else write();
    })();
    return () => { alive = false; };
  }, [program.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k, v) => { setB((x) => ({ ...x, [k]: v })); setDirty(true); };
  const save = async () => {
    setBusy("save"); setErr(null);
    const now = new Date().toISOString(); const result = clean(b);
    const { error } = await supabase.from("plm_agent_runs").insert({ org_id: orgId, program_id: program.id, kind: "program_brief", title: `Program brief: ${program.name}`, status: "done", input: { program_id: program.id, edited: true }, result, created_by: user?.id || null, finished_at: now });
    setBusy(null);
    if (error) { setErr("Couldn't save: " + error.message); return false; }
    setB(result); setAt(now); setEdited(true); setDirty(false); return true;
  };
  const exportPdf = async () => {
    // Open the tab inside the click (pop-up blockers), then save in the background.
    onExport(clean(b), at);
    if (dirty) save();
  };
  const rewrite = () => { if (!dirty && !edited || window.confirm("Replace this brief with a fresh AI draft from the program's data? Your edits will be replaced.")) write(); };

  const stale = at && program.updated_at && at < program.updated_at && !edited;
  const footer = <>
    <button className="hw-btn ghost" disabled={!!busy} onClick={rewrite}><Icon name="spark" size={14} />{busy === "ai" ? "Writing…" : "Rewrite with AI"}</button>
    <span style={{ flex: 1 }} />
    <button className="hw-btn" disabled={!b || !!busy || !dirty} onClick={save}>{busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}</button>
    <button className="hw-btn primary" disabled={!b || !!busy} onClick={exportPdf}><Icon name="note" size={14} />Export PDF</button>
  </>;

  return <Modal title={`Program brief: ${program.name}`} onClose={() => { if (!dirty || window.confirm("Close without saving your edits?")) onClose(); }} width={820} footer={footer}>
    <style>{CSS}</style>
    {!b ? <div className="pb-note">{busy === "ai" ? "Writing a first draft from the program's data: plan, formula, sourcing, claims, customer evidence. About a minute." : err || "Loading…"}</div> :
      <div className="pb-ed">
        <div className={"pb-note" + (stale ? " warn" : "")}>{edited ? "Edited by your team" : "AI draft"}{at ? ` · saved ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}. {stale ? "The program has changed since this draft; Rewrite with AI to refresh it, or edit it here." : "Edit anything, then Save. The plan, people, dates and product status in the PDF always come live from Helm."}</div>
        {err && <div className="pb-note warn">{err}</div>}
        {TEXT.map(([k, l, ph, rows]) => <label key={k}><span>{l}</span><textarea rows={rows} placeholder={ph} value={b[k] || ""} onChange={(e) => set(k, e.target.value)} /></label>)}
        <label><span>Where we are and the road to launch</span><textarea rows={4} value={b.plan_summary || ""} onChange={(e) => set("plan_summary", e.target.value)} /></label>
        {LISTS.map(([k, l, fields]) => { const list = b[k] || []; return <div key={k} className="pb-sec"><h4>{l}<span style={{ fontWeight: 400, color: "var(--ink3)" }}>{list.length || ""}</span></h4>
          {list.map((item, i) => <div key={i} className="pb-row">
            {fields ? fields.map(([f, fl, flex]) => <div key={f} style={{ flex }}><textarea rows={f === "by" || f === "owner_role" ? 1 : 2} placeholder={fl} value={item?.[f] || ""} onChange={(e) => set(k, list.map((x, j) => (j === i ? { ...x, [f]: e.target.value } : x)))} /></div>)
              : <div style={{ flex: 1 }}><textarea rows={1} value={item || ""} onChange={(e) => set(k, list.map((x, j) => (j === i ? e.target.value : x)))} /></div>}
            <button className="x" title="Remove" onClick={() => set(k, list.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
          </div>)}
          <button className="pb-add" onClick={() => set(k, [...list, blank(fields)])}>+ Add</button>
        </div>; })}
      </div>}
  </Modal>;
}
