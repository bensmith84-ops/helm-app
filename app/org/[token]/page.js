"use client";
// Shared org chart (zero-based budget share link): /org/<token>, no Helm login.
// Live from the plan: a tree that opens and closes teams in place (everyone
// above and beside stays on screen), search for anyone, and leave notes on a
// person or on the whole chart. What it shows (today's org or the plan, pay, responsibilities)
// is set per link by the owner in Finance > Zero-Based Budget > People > Share.
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useParams } from "next/navigation";

const API = process.env.NEXT_PUBLIC_HELM_API_URL || "https://helm-api-qp7o2dcl5a-uc.a.run.app";
const NAME_KEY = "helm.orgshare.name";
// Edit keys for notes posted from this browser: { [noteId]: key }.
const KEYS_KEY = "helm.orgshare.keys";
const readKeys = () => { try { return JSON.parse(localStorage.getItem(KEYS_KEY) || "{}") || {}; } catch { return {}; } };
const saveKey = (id, key) => { try { const k = readKeys(); if (key) k[id] = key; else delete k[id]; localStorage.setItem(KEYS_KEY, JSON.stringify(k)); } catch {} };
const short = (n) => { const v = Math.abs(Number(n) || 0); return `$${v >= 1e6 ? (v / 1e6).toFixed(2) + "M" : v >= 1e3 ? Math.round(v / 1e3) + "K" : Math.round(v)}`; };

async function call(body) {
  try {
    const r = await fetch(`${API}/public-org`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return r.ok ? j : { error: j.error || "Something went wrong. Please try again." };
  } catch { return { error: "Can't reach the server. Check your connection and try again." }; }
}
const money = (n, cur) => {
  const v = Math.round(Number(n) || 0);
  return cur && cur !== "USD" ? `${cur} ${v.toLocaleString("en-US")}` : `$${v.toLocaleString("en-US")}`;
};
const ago = (d) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const initials = (n) => String(n || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const PALETTE = ["#3b6fd8", "#0f8a6c", "#b5651d", "#8a4fbf", "#c23b5a", "#2b8ca8", "#6b7a1f", "#a14d8f", "#4a5fb3", "#b0462f"];
const deptColor = (d, depts) => (d ? PALETTE[Math.max(0, depts.indexOf(d)) % PALETTE.length] : "#8a8f98");
const VIEW_LABEL = { current: "Org chart, changes marked", plan: "Planned org", plan_changes: "Planned org, changes marked" };

export default function SharedOrgChart() {
  const { token } = useParams() || {};
  const [state, setState] = useState({ loading: true });
  const [open, setOpen] = useState(() => new Set());   // people whose team is expanded
  const [selected, setSelected] = useState(null);       // person (or "general") in the side panel
  const [q, setQ] = useState("");
  const [zoom, setZoom] = useState(1);
  const scroller = useRef(null);
  const started = useRef(false);

  const load = useCallback(async () => {
    const r = await call({ action: "get", token });
    setState(r.error ? { error: r.error } : { data: r });
    return r;
  }, [token]);
  useEffect(() => { if (token) load(); }, [token, load]);

  const data = state.data;
  const people = data?.people || [];
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const kids = useMemo(() => {
    const m = new Map();
    for (const p of people) { const k = p.manager_id || "root"; if (!m.has(k)) m.set(k, []); m.get(k).push(p); }
    return m;
  }, [people]);
  const teamSize = useMemo(() => {
    const memo = new Map();
    const size = (id, guard = 0) => {
      if (memo.has(id)) return memo.get(id);
      if (guard > 60) return 0;
      const n = (kids.get(id) || []).reduce((s, c) => s + 1 + size(c.id, guard + 1), 0);
      memo.set(id, n); return n;
    };
    for (const p of people) size(p.id);
    return memo;
  }, [people, kids]);
  const sortTeam = useCallback((arr) => arr.slice().sort((a, b) => (teamSize.get(b.id) || 0) - (teamSize.get(a.id) || 0) || a.name.localeCompare(b.name)), [teamSize]);
  const depts = useMemo(() => [...new Set(people.map((p) => p.department).filter(Boolean))].sort(), [people]);
  const noteCount = useMemo(() => {
    const m = new Map();
    for (const n of data?.notes || []) { const k = n.person_id || "general"; m.set(k, (m.get(k) || 0) + 1); }
    return m;
  }, [data]);

  // Start with the top person's team open (the first two levels).
  useEffect(() => {
    if (started.current || !people.length) return;
    started.current = true;
    setOpen(new Set((kids.get("root") || []).map((p) => p.id)));
    const top = (kids.get("root") || [])[0];
    if (top) setTimeout(() => { const el = document.getElementById(`oc-p-${top.id}`); if (el) el.scrollIntoView({ block: "nearest", inline: "center" }); }, 80);
  }, [people, kids]);

  const reveal = useCallback((id) => {
    // Keep the person in view after the layout changes.
    setTimeout(() => {
      const el = document.getElementById(`oc-p-${id}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }, 60);
  }, []);
  const toggle = (p) => {
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(p.id)) { n.delete(p.id); } else { n.add(p.id); }
      return n;
    });
    reveal(p.id);
  };
  const ancestors = (p) => { const out = []; let m = p.manager_id ? byId.get(p.manager_id) : null; let g = 0; while (m && g++ < 60) { out.push(m.id); m = m.manager_id ? byId.get(m.manager_id) : null; } return out; };
  const jumpTo = (p) => { setQ(""); setOpen((s) => new Set([...s, ...ancestors(p)])); setSelected(p.id); reveal(p.id); };
  const fit = () => {
    const c = scroller.current, t = c?.querySelector(".oc-tree");
    if (!c || !t) return;
    // Measure the people, not the canvas-wide wrapper, and undo the current zoom.
    const lis = [...t.querySelectorAll(":scope > ul > li")];
    if (!lis.length) return;
    const r = lis.reduce((m, li) => { const b = li.getBoundingClientRect(); return { l: Math.min(m.l, b.left), r: Math.max(m.r, b.right), h: Math.max(m.h, b.height) }; }, { l: Infinity, r: -Infinity, h: 0 });
    const w = (r.r - r.l) / zoom, h = r.h / zoom;
    const z = Math.max(0.3, Math.min(1, (c.clientWidth - 24) / w, (c.clientHeight - 24) / h));
    setZoom(+z.toFixed(2));
    setTimeout(() => { c.scrollLeft = (c.scrollWidth - c.clientWidth) / 2; c.scrollTop = 0; }, 30);
  };
  // Drag the empty background to pan around a big chart.
  const pan = useRef(null);
  const onDown = (e) => {
    if (e.button !== 0 || e.target.closest("button,a,input,textarea")) return;
    const c = scroller.current; pan.current = { x: e.clientX, y: e.clientY, l: c.scrollLeft, t: c.scrollTop };
    c.classList.add("panning");
  };
  const onMove = (e) => { const p = pan.current; if (!p) return; const c = scroller.current; c.scrollLeft = p.l - (e.clientX - p.x); c.scrollTop = p.t - (e.clientY - p.y); };
  const onUp = () => { pan.current = null; scroller.current?.classList.remove("panning"); };
  const expandAll = () => setOpen(new Set(people.filter((p) => (kids.get(p.id) || []).length).map((p) => p.id)));
  const collapseAll = () => setOpen(new Set((kids.get("root") || []).map((p) => p.id)));
  const matches = q.trim() ? people.filter((p) => `${p.name} ${p.title || ""} ${p.department || ""}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 12) : [];

  if (state.loading) return <Shell><div className="oc-empty">Loading the org chart…</div></Shell>;
  if (state.error) return <Shell><div className="oc-empty"><b>Org chart unavailable</b><span>{state.error}</span></div></Shell>;

  const org = data.org;
  const sel = selected === "general" ? "general" : selected ? byId.get(selected) : null;
  const changes = { removed: people.filter((p) => p.change === "removed").length, new: people.filter((p) => p.change === "new").length };
  const path = new Set(sel && sel !== "general" ? [sel.id, ...ancestors(sel)] : []);

  const card = (p) => (
    <Card p={p} depts={depts} size={teamSize.get(p.id) || 0} direct={(kids.get(p.id) || []).length} notes={noteCount.get(p.id) || 0}
      showPay={org.show_pay} active={selected === p.id} onPath={path.has(p.id)} isOpen={open.has(p.id)} allowNotes={org.allow_notes}
      onSelect={() => setSelected(p.id)} onToggle={() => toggle(p)} />
  );
  const branch = (p) => {
    const ch = sortTeam(kids.get(p.id) || []);
    const isOpen = open.has(p.id) && ch.length > 0;
    // A big team of people with no reports of their own stacks in columns so it stays readable.
    const leaves = ch.filter((k) => !(kids.get(k.id) || []).length);
    const stack = ch.length > 4 && leaves.length === ch.length;
    return (
      <li key={p.id}>
        {card(p)}
        {isOpen && (stack
          ? <ul><li><div className="oc-stack" style={{ "--cols": Math.min(4, Math.ceil(ch.length / 6)) }}>{ch.map((k) => <div key={k.id}>{card(k)}</div>)}</div></li></ul>
          : <ul>{ch.map((k) => branch(k))}</ul>)}
      </li>
    );
  };
  const roots = sortTeam(kids.get("root") || []);

  return (
    <Shell>
      <header className="oc-top">
        <div className="oc-title">
          <div className="oc-brand">Earth Breeze</div>
          <h1>{org.title}</h1>
          <div className="oc-meta">
            <span>{VIEW_LABEL[org.view] || "Org chart"}{org.view !== "current" && org.year ? ` · FY ${org.year}` : ""}</span>
            <span>{people.length} {people.length === 1 ? "person" : "people"}</span>
            {org.view !== "plan" && (changes.new || changes.removed) ? <span>{changes.new} new · {changes.removed} removed</span> : null}
            {org.allow_notes && <span>{(data.notes || []).length} {(data.notes || []).length === 1 ? "note" : "notes"}</span>}
          </div>
        </div>
        <div className="oc-tools">
          <div className="oc-search">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find someone…" aria-label="Find someone" />
            {matches.length > 0 && (
              <div className="oc-results" role="listbox">
                {matches.map((p) => (
                  <button key={p.id} onClick={() => jumpTo(p)} role="option">
                    <b>{p.name}</b><span>{[p.title, p.department].filter(Boolean).join(" · ")}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {org.allow_notes && <button className="oc-btn" onClick={() => setSelected("general")}>Notes on the whole chart{noteCount.get("general") ? ` (${noteCount.get("general")})` : ""}</button>}
        </div>
      </header>

      <div className="oc-bar">
        <button className="oc-btn sm" onClick={expandAll}>Expand all</button>
        <button className="oc-btn sm" onClick={collapseAll}>Collapse all</button>
        <button className="oc-btn sm" onClick={fit}>Fit to screen</button>
        <span className="oc-zoom">
          <button className="oc-btn sm" onClick={() => setZoom((z) => Math.max(0.4, +(z - 0.1).toFixed(2)))} aria-label="Zoom out">−</button>
          <span>{Math.round(zoom * 100)}%</span>
          <button className="oc-btn sm" onClick={() => setZoom((z) => Math.min(1.4, +(z + 0.1).toFixed(2)))} aria-label="Zoom in">+</button>
        </span>
        <span className="oc-hint">Click a card for details and notes · “Team” opens or closes someone's reports · drag to move around</span>
      </div>

      <div className={"oc-body" + (sel ? " with-panel" : "")}>
        <main className="oc-main">
          <div className="oc-canvas" ref={scroller} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}>
            <div className="oc-tree" style={{ zoom }}>
              <ul>{roots.map((p) => branch(p))}</ul>
            </div>
          </div>
        </main>
        {sel && (
          <Panel key={selected} sel={sel} org={org} byId={byId} kids={kids} notes={(data.notes || []).filter((n) => (sel === "general" ? !n.person_id : n.person_id === sel.id))}
            token={token} onClose={() => setSelected(null)} onDrill={(p) => { setOpen((s) => new Set([...s, p.id, ...ancestors(p)])); reveal(p.id); }}
            onSelect={(id) => { const p = byId.get(id); if (p) setOpen((s) => new Set([...s, ...ancestors(p)])); setSelected(id); reveal(id); }} onPosted={load} teamSize={teamSize} />
        )}
      </div>
      <footer className="oc-foot">Shared from Helm · updates live as the plan changes{org.allow_notes ? " · notes are visible to everyone with this link" : ""}</footer>
    </Shell>
  );
}

function Card({ p, depts, size, direct, notes, showPay, active, onPath, isOpen, onSelect, onToggle, allowNotes }) {
  const c = deptColor(p.department, depts);
  return (
    <div id={`oc-p-${p.id}`} className={"oc-card" + (active ? " active" : onPath ? " path" : "") + (p.change ? ` ch-${p.change}` : "")}>
      <button className="oc-card-main" onClick={onSelect} aria-label={`${p.name}: details and notes`}>
        <span className="oc-avatar" style={{ background: c }}>{initials(p.name)}</span>
        <span className="oc-who">
          <b>{p.name}</b>
          {p.title && <span className="oc-role">{p.title}</span>}
          <span className="oc-tags">
            {p.department && <span className="oc-dept" style={{ "--dc": c }}>{p.department}</span>}
            {p.change === "new" && <span className="oc-chg new">New role</span>}
            {p.change === "removed" && <span className="oc-chg removed">Removed</span>}

          </span>
          {showPay && p.pay && (
            <span className="oc-paydiff" title={`Now ${p.pay.current == null ? "—" : money(p.pay.current, p.pay.currency)} · FY plan ${money(p.pay.salary, p.pay.currency)}${p.pay.bonus ? ` + ${money(p.pay.bonus, p.pay.currency)} bonus` : ""}, ${p.pay.months} months (USD shown)`}>
              <span className="old">{p.pay.current_usd == null ? "new" : short(p.pay.current_usd)}</span>
              <span className="arr">→</span>
              <b>{short(p.pay.plan_usd)}</b>
              {p.pay.change_pct != null && Math.abs(p.pay.change_pct) >= 0.05 && <span className={p.pay.change_pct > 0 ? "up" : "down"}>{p.pay.change_pct > 0 ? "+" : ""}{p.pay.change_pct.toFixed(1)}%</span>}
            </span>
          )}
          {((p.responsibilities || []).length > 0 || (p.kpis || []).length > 0) && <span className="oc-rolecount">{[(p.responsibilities || []).length && `${p.responsibilities.length} responsibilit${p.responsibilities.length === 1 ? "y" : "ies"}`, (p.kpis || []).length && `${p.kpis.length} KPI${p.kpis.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</span>}
        </span>
        {allowNotes && notes > 0 && <span className="oc-notes" title={`${notes} note${notes === 1 ? "" : "s"}`}>{notes}</span>}
      </button>
      {direct > 0 && (
        <button className={"oc-drill" + (isOpen ? " open" : "")} onClick={onToggle} aria-expanded={isOpen}>
          {isOpen ? "▾ Hide team" : "▸ Team"} <span>{direct} direct{size > direct ? ` · ${size} total` : ""}</span>
        </button>
      )}
    </div>
  );
}

function Panel({ sel, org, byId, kids, notes, token, onClose, onDrill, onSelect, onPosted, teamSize }) {
  const general = sel === "general";
  const [author, setAuthor] = useState(() => { try { return localStorage.getItem(NAME_KEY) || ""; } catch { return ""; } });
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [keys, setKeys] = useState(readKeys);
  const [editing, setEditing] = useState(null);   // { id, body }
  const mgr = !general && sel.manager_id ? byId.get(sel.manager_id) : null;
  const reports = !general ? (kids.get(sel.id) || []) : [];
  const post = async () => {
    setErr("");
    if (!author.trim()) { setErr("Add your name so others know who left the note."); return; }
    if (!body.trim()) { setErr("Write a note first."); return; }
    setBusy(true);
    try { localStorage.setItem(NAME_KEY, author.trim()); } catch {}
    const r = await call({ action: "note", token, person_id: general ? null : sel.id, author, body });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    if (r.note && r.key) { saveKey(r.note.id, r.key); setKeys(readKeys()); }
    setBody(""); onPosted();
  };
  const saveEdit = async () => {
    setErr("");
    const r = await call({ action: "note_edit", token, id: editing.id, key: keys[editing.id], body: editing.body });
    if (r.error) { setErr(r.error); return; }
    setEditing(null); onPosted();
  };
  const remove = async (n) => {
    setErr("");
    if (editing?.id !== `del:${n.id}`) { setEditing({ id: `del:${n.id}` }); return; }   // ask once, in the page
    const r = await call({ action: "note_delete", token, id: n.id, key: keys[n.id] });
    if (r.error) { setErr(r.error); return; }
    saveKey(n.id, null); setKeys(readKeys()); setEditing(null); onPosted();
  };
  return (
    <aside className="oc-panel" aria-label={general ? "Notes on the whole chart" : `${sel.name} details`}>
      <div className="oc-panel-head">
        <div>
          <h2>{general ? "Notes on the whole chart" : sel.name}</h2>
          {!general && <div className="oc-sub">{[sel.title, sel.department].filter(Boolean).join(" · ")}</div>}
        </div>
        <button className="oc-x" onClick={onClose} aria-label="Close">×</button>
      </div>
      {!general && (
        <div className="oc-facts">
          {sel.change && <div><span>Plan</span><b>{sel.change === "new" ? "New role" : "Removed in the plan"}</b></div>}
          <div><span>Reports to</span>{mgr ? <button className="oc-link" onClick={() => onSelect(mgr.id)}>{mgr.name}</button> : <b>—</b>}</div>
          <div><span>Team</span><b>{reports.length} direct{(teamSize.get(sel.id) || 0) > reports.length ? `, ${teamSize.get(sel.id)} in total` : ""}</b>
            {reports.length > 0 && <button className="oc-link" onClick={() => onDrill(sel)}>View team ↓</button>}</div>
          {org.show_pay && sel.pay && (<>
            <div><span>Current salary</span><b>{sel.pay.current == null ? "New role" : `${money(sel.pay.current, sel.pay.currency)}${sel.pay.currency !== "USD" ? ` (≈ ${money(sel.pay.current_usd)})` : ""}`}</b></div>
            <div><span>FY plan</span><b>{money(sel.pay.salary, sel.pay.currency)} salary{sel.pay.bonus ? ` + ${money(sel.pay.bonus, sel.pay.currency)} bonus` : ""}{sel.pay.change_pct != null && Math.abs(sel.pay.change_pct) >= 0.05 ? ` (${sel.pay.change_pct > 0 ? "+" : ""}${sel.pay.change_pct.toFixed(1)}%)` : ""}</b></div>
            <div><span>Plan cost</span><b>{money(sel.pay.plan_usd)} for {sel.pay.months} month{sel.pay.months === 1 ? "" : "s"} paid</b></div>
          </>)}
        </div>
      )}
      {!general && org.show_roles && !(sel.responsibilities || []).length && !(sel.kpis || []).length && (
        <div className="oc-roles"><h3>Responsibilities &amp; KPIs</h3><div className="oc-none">None added in Helm yet.</div></div>
      )}
      {!general && org.show_roles && ((sel.responsibilities || []).length > 0 || (sel.kpis || []).length > 0) && (
        <div className="oc-roles">
          {(sel.responsibilities || []).length > 0 && (<><h3>Responsibilities &amp; accountabilities</h3><ul>{sel.responsibilities.map((r, i) => <li key={i}>{r}</li>)}</ul></>)}
          {(sel.kpis || []).length > 0 && (<><h3>KPIs</h3><ul>{sel.kpis.map((k, i) => <li key={i}>{k.name}{k.target ? <em> · {k.target}</em> : null}</li>)}</ul></>)}
        </div>
      )}
      {org.allow_notes && (
        <div className="oc-thread">
          <h3>Notes {notes.length ? `(${notes.length})` : ""}</h3>
          {notes.length === 0 && <div className="oc-none">No notes yet.</div>}
          {notes.map((n) => (
            <div key={n.id} className={"oc-note" + (n.resolved ? " resolved" : "")}>
              <div className="oc-note-h"><b>{n.author}</b><span>{ago(n.created_at)}{n.edited_at ? " · edited" : ""}{n.resolved ? " · resolved" : ""}</span></div>
              {editing?.id === n.id ? (
                <div className="oc-edit">
                  <textarea value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} rows={3} maxLength={2000} aria-label="Edit note" />
                  <div className="oc-note-acts"><button className="oc-btn sm primary" onClick={saveEdit}>Save</button><button className="oc-btn sm" onClick={() => setEditing(null)}>Cancel</button></div>
                </div>
              ) : <div className="oc-note-b">{n.body}</div>}
              {keys[n.id] && editing?.id !== n.id && (
                <div className="oc-note-acts">
                  <button className="oc-link" onClick={() => setEditing({ id: n.id, body: n.body })}>Edit</button>
                  {editing?.id === `del:${n.id}`
                    ? <><span className="oc-confirm">Delete this note?</span><button className="oc-link danger" onClick={() => remove(n)}>Delete</button><button className="oc-link" onClick={() => setEditing(null)}>Keep</button></>
                    : <button className="oc-link danger" onClick={() => remove(n)}>Delete</button>}
                </div>
              )}
            </div>
          ))}
          <div className="oc-form">
            <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Your name" maxLength={80} aria-label="Your name" />
            <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={general ? "A note on the whole org chart…" : `A note about ${sel.name}'s role or team…`} rows={3} maxLength={2000} aria-label="Note" />
            {err && <div className="oc-err">{err}</div>}
            <button className="oc-btn primary" onClick={post} disabled={busy}>{busy ? "Posting…" : "Add note"}</button>
          </div>
        </div>
      )}
    </aside>
  );
}

function Shell({ children }) {
  return (
    <div className="oc">
      <style>{CSS}</style>
      {children}
    </div>
  );
}

const CSS = `
.oc{--bg:#f6f7f9;--surface:#fff;--surface2:#f1f3f6;--text:#14171c;--text2:#4a515c;--text3:#7a828e;--line:#e2e5ea;--line2:#c9ced6;--accent:#2f5fd0;--accent-ink:#1e46a8;--new:#0f8a6c;--removed:#c23b3b;--shadow:0 1px 2px rgba(16,24,40,.06),0 1px 3px rgba(16,24,40,.08);
  min-height:100vh;background:var(--bg);color:var(--text);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;
  padding:20px max(16px,env(safe-area-inset-left,0px)) 32px max(16px,env(safe-area-inset-right,0px));box-sizing:border-box}
@media (prefers-color-scheme:dark){.oc{--bg:#0f1115;--surface:#171a20;--surface2:#1e222a;--text:#eceef1;--text2:#b5bcc6;--text3:#8a929e;--line:#2a2f38;--line2:#3a404b;--accent:#6b93f2;--accent-ink:#9db8f7;--new:#3fc39f;--removed:#ef6b6b;--shadow:none}}
.oc *{box-sizing:border-box}
@media (min-width:901px){
  .oc{height:100vh;min-height:0;display:flex;flex-direction:column;overflow:hidden;padding-bottom:12px}
  .oc-body{flex:1;min-height:0}
  .oc-main{display:flex;flex-direction:column;min-height:0}
  .oc-canvas{flex:1;max-height:none!important;height:100%}
  .oc-panel{position:static!important;max-height:100%!important}
}
.oc-canvas{cursor:grab}.oc-canvas.panning{cursor:grabbing;user-select:none}
:where(.oc) button{font:inherit;color:inherit;cursor:pointer}
.oc-top{display:flex;gap:16px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;margin:0 0 14px}
.oc-brand{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--text3)}
.oc-title h1{margin:2px 0 6px;font-size:24px;line-height:1.2;text-wrap:balance}
.oc-meta{display:flex;flex-wrap:wrap;gap:6px 14px;color:var(--text3);font-size:12.5px}
.oc-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.oc-search{position:relative}
.oc-search input{width:240px;max-width:100%;padding:8px 12px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--text);font:inherit}
.oc-results{position:absolute;z-index:20;top:calc(100% + 4px);right:0;width:300px;max-width:90vw;background:var(--surface);border:1px solid var(--line);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.15);overflow:hidden}
.oc-results button{display:block;width:100%;text-align:left;padding:8px 12px;border:0;background:none;border-top:1px solid var(--line)}
.oc-results button:first-child{border-top:0}.oc-results button:hover{background:var(--surface2)}
.oc-results b{display:block;font-size:13px}.oc-results span{font-size:12px;color:var(--text3)}
.oc-btn{padding:8px 12px;border-radius:8px;border:1px solid var(--line);background:var(--surface);font-size:13px}
.oc-btn.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}.oc-btn:disabled{opacity:.6;cursor:default}
.oc-up{margin-left:auto;border:1px solid var(--line)!important;background:var(--surface)!important;color:var(--text)!important;padding:5px 10px!important}
.oc-body{display:grid;grid-template-columns:minmax(0,1fr);gap:16px}
.oc-body.with-panel{grid-template-columns:minmax(0,1fr) 380px}
.oc-main{min-width:0}
.oc-stem{width:1px;height:20px;background:var(--line)}
.oc-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);display:flex;flex-direction:column;min-width:0;position:relative}
.oc-card.big{width:min(420px,100%)}
.oc-card.active{border-color:var(--accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 25%,transparent)}
.oc-card.ch-removed{opacity:.72}.oc-card.ch-removed .oc-who>b{text-decoration:line-through}
.oc-card.ch-new{border-style:dashed;border-color:var(--new)}
.oc-card-main{display:flex;gap:10px;align-items:flex-start;text-align:left;border:0;background:none;padding:12px;border-radius:12px;width:100%}
.oc-avatar{flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:12.5px;font-weight:700}
.oc-card.big .oc-avatar{width:44px;height:44px;font-size:14px}
.oc-who{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.oc-who b{font-size:14px;overflow-wrap:anywhere}.oc-card.big .oc-who b{font-size:16px}
.oc-role{font-size:12.5px;color:var(--text2);overflow-wrap:anywhere}
.oc-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.oc-dept{font-size:11px;padding:1px 7px;border-radius:999px;background:color-mix(in srgb,var(--dc) 14%,transparent);color:var(--text2)}
.oc-chg{font-size:11px;padding:1px 7px;border-radius:999px;font-weight:600}
.oc-chg.new{background:color-mix(in srgb,var(--new) 16%,transparent);color:var(--new)}
.oc-chg.removed{background:color-mix(in srgb,var(--removed) 14%,transparent);color:var(--removed)}
.oc-pay{font-size:11px;padding:1px 7px;border-radius:999px;background:var(--surface2);color:var(--text2);font-variant-numeric:tabular-nums}
.oc-notes{flex:none;min-width:22px;height:22px;padding:0 6px;border-radius:999px;background:var(--accent);color:#fff;font-size:11.5px;font-weight:700;display:grid;place-items:center}
.oc-drill{border:0;border-top:1px solid var(--line);background:var(--surface2);padding:8px 12px;border-radius:0 0 12px 12px;text-align:left;font-size:12.5px;font-weight:600;color:var(--accent-ink)}
.oc-drill span{font-weight:400;color:var(--text3)}.oc-drill:hover{background:color-mix(in srgb,var(--accent) 10%,var(--surface2))}
.oc-drill.static{color:var(--text3);font-weight:400}
.oc-panel{background:var(--surface);border:1px solid var(--line);border-radius:12px;box-shadow:var(--shadow);padding:16px;align-self:start;position:sticky;top:16px;max-height:calc(100vh - 32px);overflow:auto}
.oc-panel-head{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.oc-panel h2{margin:0;font-size:17px}.oc-sub{color:var(--text2);font-size:13px;margin-top:2px}
.oc-x{border:0;background:none;font-size:22px;line-height:1;color:var(--text3);padding:0 4px}
.oc-facts{margin:14px 0 4px;display:grid;gap:8px}
.oc-facts>div{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;font-size:13px}
.oc-facts span{width:92px;color:var(--text3);font-size:12px}
.oc-link{border:0;background:none;padding:0;color:var(--accent-ink);font-weight:600}
.oc-roles h3,.oc-thread h3{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--text3);margin:16px 0 6px}
.oc-roles ul{margin:0;padding-left:18px;color:var(--text2);font-size:13px;line-height:1.5}.oc-roles em{color:var(--text3);font-style:normal}
.oc-none{color:var(--text3);font-size:13px}
.oc-note{border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin-bottom:8px}
.oc-note.resolved{opacity:.6}
.oc-note-acts{display:flex;gap:10px;align-items:center;margin-top:6px;font-size:12px}
.oc-link.danger{color:var(--removed)}.oc-confirm{color:var(--text2)}
.oc-edit textarea{width:100%;margin-top:6px;font:inherit;font-size:13px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--text);resize:vertical}
.oc-paydiff{display:flex;flex-wrap:nowrap;align-items:baseline;gap:4px;font-size:11.5px;font-variant-numeric:tabular-nums;white-space:nowrap;margin-top:2px}
.oc-paydiff>*{flex:none}
.oc-paydiff .old,.oc-paydiff .arr{color:var(--text3)}.oc-paydiff b{color:var(--text)}
.oc-paydiff .up{color:var(--removed);font-size:10.5px}.oc-paydiff .down{color:var(--new);font-size:10.5px}
.oc-rolecount{display:block;font-size:10.5px;color:var(--text3)}
.oc-note-h{display:flex;justify-content:space-between;gap:8px;font-size:12.5px}.oc-note-h span{color:var(--text3);white-space:nowrap}
.oc-note-b{font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px;line-height:1.45}
.oc-form{display:grid;gap:8px;margin-top:10px}
.oc-form input,.oc-form textarea{width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--line);background:var(--surface2);color:var(--text);font:inherit;resize:vertical}
.oc-err{color:var(--removed);font-size:12.5px}
.oc-empty{display:flex;flex-direction:column;gap:6px;align-items:center;justify-content:center;min-height:50vh;color:var(--text2);text-align:center}
.oc-foot{margin:10px 0 0;color:var(--text3);font-size:12px}

.oc-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px}
.oc-btn.sm{padding:5px 10px;font-size:12.5px}
.oc-zoom{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--text3);font-variant-numeric:tabular-nums}
.oc-hint{margin-left:auto;font-size:12px;color:var(--text3)}
.oc-canvas{overflow:auto;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:20px 12px;max-height:calc(100vh - 210px);min-height:320px}
.oc-tree ul{padding-top:20px;position:relative;display:flex;justify-content:center;margin:0;padding-left:0}
.oc-tree>ul{padding-top:0;width:max-content;min-width:100%}
.oc-tree li{list-style:none;position:relative;padding:20px 6px 0;display:flex;flex-direction:column;align-items:center}
.oc-tree li::before,.oc-tree li::after{content:'';position:absolute;top:0;right:50%;width:50%;height:20px;border-top:1px solid var(--line2)}
.oc-tree li::after{right:auto;left:50%;border-left:1px solid var(--line2)}
.oc-tree li:only-child::before,.oc-tree li:only-child::after{display:none}
.oc-tree li:only-child{padding-top:0}
.oc-tree li:first-child::before,.oc-tree li:last-child::after{border:0 none}
.oc-tree li:last-child::before{border-right:1px solid var(--line2);border-radius:0 8px 0 0}
.oc-tree li:first-child::after{border-radius:8px 0 0 0}
.oc-tree ul ul::before{content:'';position:absolute;top:0;left:50%;width:0;height:20px;border-left:1px solid var(--line2)}
.oc-tree>ul>li:only-child{padding-top:0}
.oc-tree .oc-card{width:236px}
.oc-stack{display:grid;grid-template-columns:repeat(var(--cols),236px);gap:8px;padding:8px;border:1px dashed var(--line2);border-radius:12px}
.oc-card.path{border-color:color-mix(in srgb,var(--accent) 55%,var(--line))}
.oc-drill.open{color:var(--text2)}
@media (max-width:900px){.oc-body.with-panel{grid-template-columns:minmax(0,1fr)}
  .oc-hint{display:none}.oc-canvas{max-height:none}
  .oc-panel{position:fixed;inset:auto 0 0 0;max-height:80vh;border-radius:16px 16px 0 0;z-index:30;padding-bottom:max(16px,env(safe-area-inset-bottom,0px));box-shadow:0 -8px 30px rgba(0,0,0,.2)}
  .oc-search input{width:100%}.oc-tools{width:100%}.oc-search{flex:1}}
`;
