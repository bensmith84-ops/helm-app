"use client";
// PLM → Packaging: artwork for labels, cartons, pouches and other components.
// Each component keeps numbered versions of its artwork (images or PDFs, in the
// private "packaging-artwork" bucket). Reviewers pin comments to a spot on the
// artwork, reply and resolve them, compare versions side by side and approve or
// request changes; a new version carries the reviewers forward.
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callWork } from "../lib/rdAdvisor";
import { Icon, Chip, Modal, Seg, Avatar } from "./work/ui";

const BUCKET = "packaging-artwork";
export const COMPONENTS = [["label", "Label"], ["carton", "Carton"], ["pouch", "Pouch"], ["box", "Box / mailer"], ["insert", "Insert"], ["sticker", "Sticker / seal"], ["shipper", "Shipper case"], ["dieline", "Dieline"], ["other", "Other"]];
const COMP = Object.fromEntries(COMPONENTS);
export const MARKETS = ["US", "CA", "UK", "EU", "AU", "Global"];
export const STATUS = {
  draft: ["Draft", "slate"], in_review: ["In review", "blue"], changes_requested: ["Changes requested", "coral"],
  approved: ["Approved", "green"], released: ["Released to print", "teal"], archived: ["Archived", "slate"], superseded: ["Superseded", "slate"],
};
const StatusChip = ({ s }) => { const [l, t] = STATUS[s] || [s, "slate"]; return <Chip t={t} dot>{l}</Chip>; };
const fmtD = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const ago = (d) => {
  if (!d) return ""; const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)}m ago`; if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`; return fmtD(d);
};
const isImg = (m, n) => /^image\//.test(m || "") || /\.(png|jpe?g|gif|webp|svg)$/i.test(n || "");
const isPdf = (m, n) => /pdf/.test(m || "") || /\.(pdf|ai)$/i.test(n || "");
const safeName = (n) => String(n || "file").normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/_+/g, "_").slice(-80);
const nameOf = (people, id) => { const p = people[id]; return p?.display_name || p?.email || "Someone"; };

// The status a version gets from its reviewers' decisions.
export function rollup(approvals) {
  const a = approvals || [];
  if (a.some((x) => x.decision === "changes_requested")) return "changes_requested";
  if (a.length && a.every((x) => x.decision === "approved")) return "approved";
  return "in_review";
}

// ───────────────────────── artwork rendering ─────────────────────────
let pdfjsP = null;
function loadPdfjs() {
  if (typeof window === "undefined") return Promise.reject(new Error("no window"));
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsP) pdfjsP = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    s.onload = () => { const L = window.pdfjsLib; if (!L) return rej(new Error("pdf.js missing")); L.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"; res(L); };
    s.onerror = () => { pdfjsP = null; rej(new Error("Couldn't load the PDF viewer")); };
    document.head.appendChild(s);
  });
  return pdfjsP;
}
const urlCache = new Map(); const pageCache = new Map();
async function signedUrl(path) {
  const c = urlCache.get(path); if (c && c.exp > Date.now()) return c.url;
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (!data?.signedUrl) throw new Error("Couldn't open the file");
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60 * 1000 });
  return data.signedUrl;
}
// Pages of a version as image URLs: an image is one page; a PDF is drawn page by page.
async function renderPages(v, { scale = 2, maxPages = 12 } = {}) {
  const key = `${v.file_path}|${scale}|${maxPages}`;
  if (pageCache.has(key)) return pageCache.get(key);
  const p = (async () => {
    const url = await signedUrl(v.file_path);
    if (isImg(v.mime, v.file_name)) return { pages: [url], total: 1, url };
    if (!isPdf(v.mime, v.file_name)) return { pages: [], total: 0, url };
    const L = await loadPdfjs();
    const buf = await (await fetch(url)).arrayBuffer();
    const doc = await L.getDocument({ data: buf }).promise;
    const out = [];
    for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
      const page = await doc.getPage(i); const vp = page.getViewport({ scale });
      const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
      out.push(c.toDataURL("image/png"));
    }
    return { pages: out, total: doc.numPages, url };
  })();
  pageCache.set(key, p); p.catch(() => pageCache.delete(key));
  return p;
}
function usePages(v, opts) {
  const [st, setSt] = useState({ loading: true });
  const scale = opts?.scale; const maxPages = opts?.maxPages;
  useEffect(() => {
    if (!v?.file_path) { setSt({ loading: false, pages: [] }); return; }
    let alive = true; setSt({ loading: true });
    renderPages(v, { scale, maxPages }).then((r) => alive && setSt({ loading: false, ...r }), (e) => alive && setSt({ loading: false, pages: [], error: e.message }));
    return () => { alive = false; };
  }, [v?.file_path, v?.mime, v?.file_name, scale, maxPages]);
  return st;
}

function Thumb({ v }) {
  const st = usePages(v, { scale: 0.5, maxPages: 1 });
  if (!v) return <div className="pk-thumb empty"><Icon name="box" size={26} sw={1.3} /><small>No artwork yet</small></div>;
  if (st.loading) return <div className="pk-thumb empty"><small>Loading…</small></div>;
  if (!st.pages?.length) return <div className="pk-thumb empty"><Icon name="clip" size={22} sw={1.4} /><small>{v.file_name}</small></div>;
  return <div className="pk-thumb"><img src={st.pages[0]} alt="" /></div>;
}

// One version's artwork with numbered pins. Click to drop a pin when pinning.
function Artwork({ v, comments, activeId, onPin, onPick, zoom, pinning, draft }) {
  const st = usePages(v, { scale: 2, maxPages: 12 });
  if (!v) return <div className="pk-art-empty">Upload the first version of this artwork.</div>;
  if (st.loading) return <div className="pk-art-empty">Loading artwork…</div>;
  if (st.error || !st.pages?.length) return <div className="pk-art-empty">
    <p>{st.error || "This file type can't be previewed here."}</p>
    {st.url && <a className="hw-btn" href={st.url} target="_blank" rel="noreferrer"><Icon name="download" size={14} />Open {v.file_name}</a>}
  </div>;
  const roots = comments.filter((c) => !c.parent_id && c.x != null);
  return <div className="pk-pages" style={{ width: `${zoom}%` }}>
    {st.pages.map((src, i) => <div key={i} className={"pk-page" + (pinning ? " pin" : "")}
      onClick={(e) => { if (!pinning) return; const r = e.currentTarget.getBoundingClientRect(); onPin({ page: i + 1, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); }}>
      <img src={src} alt={`${v.file_name} page ${i + 1}`} draggable={false} />
      {roots.filter((c) => (c.page || 1) === i + 1).map((c) => <button key={c.id} className={"pk-pin" + (c.resolved ? " done" : "") + (activeId === c.id ? " on" : "")}
        style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }} onClick={(e) => { e.stopPropagation(); onPick(c.id); }} title={c.body}>{c.n}</button>)}
      {draft && draft.page === i + 1 && <span className="pk-pin draft" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%` }}>+</span>}
      {st.pages.length > 1 && <span className="pk-pageno">Page {i + 1}</span>}
    </div>)}
    {st.total > st.pages.length && <div className="pk-art-empty">Showing the first {st.pages.length} of {st.total} pages. <a href={st.url} target="_blank" rel="noreferrer">Open the full file</a></div>}
  </div>;
}

// ───────────────────────── data ─────────────────────────
function usePackaging(orgId, programId) {
  const [d, setD] = useState(null); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!orgId) return; let alive = true;
    (async () => {
      let q = supabase.from("plm_pack_items").select("*").eq("org_id", orgId).order("updated_at", { ascending: false });
      if (programId) q = q.eq("program_id", programId);
      const [{ data: items }, { data: programs }, { data: people }] = await Promise.all([
        q, supabase.from("plm_programs").select("id,name").eq("org_id", orgId).is("deleted_at", null).order("name"),
        supabase.from("profiles").select("id,display_name,email,avatar_url").eq("org_id", orgId),
      ]);
      const ids = (items || []).map((i) => i.id);
      const [{ data: versions }, { data: comments }] = ids.length ? await Promise.all([
        supabase.from("plm_pack_versions").select("id,item_id,version,file_path,file_name,mime,status,created_at").in("item_id", ids),
        supabase.from("plm_pack_comments").select("id,item_id,version_id,resolved,parent_id").in("item_id", ids),
      ]) : [{ data: [] }, { data: [] }];
      if (!alive) return;
      setD({ items: items || [], versions: versions || [], comments: comments || [], programs: programs || [], people: Object.fromEntries((people || []).map((p) => [p.id, p])) });
    })();
    return () => { alive = false; };
  }, [orgId, programId, tick]);
  return [d, reload];
}

// ───────────────────────── home ─────────────────────────
export default function PLMPackaging({ programId, embedded, onOpenProgram }) {
  const { orgId } = useAuth();
  const [d, reload] = usePackaging(orgId, programId);
  const [open, setOpen] = useState(null); const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState("active"); const [comp, setComp] = useState(""); const [prog, setProg] = useState(""); const [q, setQ] = useState("");
  const latest = useMemo(() => {
    const m = {}; for (const v of d?.versions || []) if (!m[v.item_id] || v.version > m[v.item_id].version) m[v.item_id] = v; return m;
  }, [d]);
  const openCount = useMemo(() => {
    const m = {}; for (const c of d?.comments || []) if (!c.parent_id && !c.resolved && latest[c.item_id]?.id === c.version_id) m[c.item_id] = (m[c.item_id] || 0) + 1; return m;
  }, [d, latest]);
  const shown = useMemo(() => (d?.items || []).filter((i) =>
    (status === "all" || (status === "active" ? !["archived"].includes(i.status) : i.status === status))
    && (!comp || i.component === comp) && (!prog || i.program_id === prog)
    && (!q || `${i.name} ${i.sku || ""} ${i.market || ""}`.toLowerCase().includes(q.toLowerCase()))), [d, status, comp, prog, q]);
  const counts = useMemo(() => { const m = {}; for (const i of d?.items || []) m[i.status] = (m[i.status] || 0) + 1; return m; }, [d]);
  const progName = (id) => d?.programs.find((p) => p.id === id)?.name;

  if (open && d) {
    const item = d.items.find((i) => i.id === open);
    if (item) return <div className={"pk" + (embedded ? " embedded" : "")}><style>{PK_CSS}</style>
      <ItemDetail item={item} programs={d.programs} people={d.people} onBack={() => { setOpen(null); reload(); }} onChanged={reload} onOpenProgram={onOpenProgram} /></div>;
  }
  return <div className={"pk" + (embedded ? " embedded" : "")}><style>{PK_CSS}</style>
    <div className="pk-top"><div><b>Packaging</b><span>Artwork for labels, cartons and pouches: versions, pinned comments, side-by-side compare and approvals.</span></div>
      <button className="hw-btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />New artwork</button></div>
    {!d ? <div className="pk-empty">Loading…</div> : <>
      <div className="pk-stats">
        {[["in_review", "In review"], ["changes_requested", "Changes requested"], ["approved", "Approved"], ["released", "Released"]].map(([k, l]) =>
          <button key={k} className={"pk-stat" + (status === k ? " on" : "")} onClick={() => setStatus(status === k ? "active" : k)}><b>{counts[k] || 0}</b><span>{l}</span></button>)}
      </div>
      <div className="pk-bar">
        <input className="hw-input" placeholder="Search name, SKU or market…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 260 }} />
        <select className="hw-input" value={comp} onChange={(e) => setComp(e.target.value)} style={{ maxWidth: 170 }}><option value="">All components</option>{COMPONENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {!programId && <select className="hw-input" value={prog} onChange={(e) => setProg(e.target.value)} style={{ maxWidth: 220 }}><option value="">All programs</option>{d.programs.filter((p) => d.items.some((i) => i.program_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <span style={{ flex: 1 }} />
        <Seg value={["active", "all", "archived"].includes(status) ? status : ""} options={[["active", "Active"], ["all", "All"], ["archived", "Archived"]]} onChange={setStatus} />
      </div>
      {!d.items.length ? <div className="pk-empty"><b>No packaging artwork yet</b><p>Add a label, carton or pouch and upload its artwork (PNG, JPG or PDF). Each upload becomes a new version your team can comment on and approve.</p>
        <button className="hw-btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />New artwork</button></div>
        : !shown.length ? <div className="pk-empty">Nothing matches those filters.</div>
        : <div className="pk-grid">{shown.map((i) => <button key={i.id} className="pk-card" onClick={() => setOpen(i.id)}>
          <Thumb v={latest[i.id]} />
          <div className="pk-card-b">
            <b>{i.name}</b>
            <small>{[COMP[i.component] || i.component, i.market, i.sku].filter(Boolean).join(" · ")}</small>
            {!programId && i.program_id && <small className="pk-prog">{progName(i.program_id)}</small>}
            <div className="pk-card-f"><StatusChip s={i.status} />{i.current_version > 0 && <span className="pk-v">v{i.current_version}</span>}
              {openCount[i.id] > 0 && <span className="pk-cc" title="Open comments on the latest version"><Icon name="msg" size={12} />{openCount[i.id]}</span>}
              <span style={{ flex: 1 }} />{i.owner_id && <Avatar person={d.people[i.owner_id]} id={i.owner_id} size={20} />}</div>
          </div>
        </button>)}</div>}
    </>}
    {adding && d && <NewItem programs={d.programs} people={d.people} programId={programId} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); reload(); setOpen(id); }} />}
  </div>;
}

// ───────────────────────── create / upload ─────────────────────────
async function uploadVersion({ orgId, userId, item, file, notes }) {
  const n = (item.current_version || 0) + 1;
  const path = `${orgId}/${item.id}/v${n}-${Date.now()}-${safeName(file.name)}`;
  const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream" });
  if (upErr) throw new Error(upErr.message || "Upload failed");
  const { data: v, error } = await supabase.from("plm_pack_versions").insert({ org_id: orgId, item_id: item.id, version: n, file_path: path, file_name: file.name, mime: file.type || null, size_bytes: file.size, notes: notes || null, status: "in_review", created_by: userId || null }).select().single();
  if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(error.message); }
  // Earlier versions still waiting on review are superseded; reviewers carry forward.
  const { data: prev } = await supabase.from("plm_pack_versions").select("id,version,status").eq("item_id", item.id).lt("version", n).order("version", { ascending: false });
  const open = (prev || []).filter((p) => p.status === "in_review" || p.status === "changes_requested").map((p) => p.id);
  if (open.length) await supabase.from("plm_pack_versions").update({ status: "superseded" }).in("id", open);
  if (prev?.[0]) {
    const { data: ap } = await supabase.from("plm_pack_approvals").select("reviewer_id").eq("version_id", prev[0].id);
    if (ap?.length) await supabase.from("plm_pack_approvals").insert(ap.map((a) => ({ org_id: orgId, version_id: v.id, reviewer_id: a.reviewer_id, decision: "pending" })));
  }
  await supabase.from("plm_pack_items").update({ current_version: n, status: "in_review", updated_at: new Date().toISOString() }).eq("id", item.id);
  return v;
}

function FilePick({ file, setFile }) {
  const [over, setOver] = useState(false);
  return <label className={"pk-drop" + (over ? " over" : "")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
    onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) setFile(f); }}>
    <input type="file" accept="image/*,application/pdf,.pdf,.ai" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} />
    <Icon name="clip" size={18} />{file ? <span><b>{file.name}</b> · {(file.size / 1048576).toFixed(1)} MB</span> : <span>Drop artwork here or <u>choose a file</u> (PNG, JPG or PDF, up to 50 MB)</span>}
  </label>;
}

function NewItem({ programs, people, programId, onClose, onSaved }) {
  const { orgId, user } = useAuth();
  const [f, setF] = useState({ name: "", program_id: programId || "", sku: "", component: "label", market: "US", owner_id: user?.id || "", due_date: "", notes: "" });
  const [file, setFile] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    if (!f.name.trim()) { setErr("Give it a name"); return; }
    if (file && file.size > 50 * 1048576) { setErr("That file is over 50 MB"); return; }
    setBusy(true); setErr("");
    try {
      const { data: item, error } = await supabase.from("plm_pack_items").insert({ org_id: orgId, name: f.name.trim(), program_id: f.program_id || null, sku: f.sku || null, component: f.component, market: f.market || null, owner_id: f.owner_id || null, due_date: f.due_date || null, notes: f.notes || null, status: "draft", created_by: user?.id || null }).select().single();
      if (error) throw new Error(error.message);
      if (file) await uploadVersion({ orgId, userId: user?.id, item, file, notes: "First version" });
      onSaved(item.id);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  return <Modal title="New packaging artwork" onClose={onClose} width={620} footer={<>{err && <span className="pk-err">{err}</span>}<span style={{ flex: 1 }} />
    <button className="hw-btn ghost" onClick={onClose}>Cancel</button><button className="hw-btn primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Create"}</button></>}>
    <div className="pk-form">
      <label className="wide">Name<input className="hw-input" autoFocus placeholder="e.g. Pure Clean dish tabs – front label" value={f.name} onChange={set("name")} /></label>
      <label>Component<select className="hw-input" value={f.component} onChange={set("component")}>{COMPONENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label>Market<select className="hw-input" value={f.market} onChange={set("market")}><option value="">—</option>{MARKETS.map((m) => <option key={m}>{m}</option>)}</select></label>
      <label>Program<select className="hw-input" value={f.program_id} onChange={set("program_id")}><option value="">— Not linked —</option>{programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>SKU<input className="hw-input" value={f.sku} onChange={set("sku")} /></label>
      <label>Owner<select className="hw-input" value={f.owner_id} onChange={set("owner_id")}><option value="">—</option>{Object.values(people).map((p) => <option key={p.id} value={p.id}>{p.display_name || p.email}</option>)}</select></label>
      <label>Due<input className="hw-input" type="date" value={f.due_date} onChange={set("due_date")} /></label>
      <label className="wide">Notes<textarea className="hw-input" rows={2} value={f.notes} onChange={set("notes")} placeholder="Printer, substrate, dimensions, claims to check…" /></label>
      <div className="wide"><FilePick file={file} setFile={setFile} /></div>
    </div>
  </Modal>;
}

function NewVersion({ item, prevOpen, onClose, onSaved }) {
  const { orgId, user } = useAuth();
  const [file, setFile] = useState(null); const [notes, setNotes] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const save = async () => {
    if (!file) { setErr("Choose the new artwork file"); return; }
    if (file.size > 50 * 1048576) { setErr("That file is over 50 MB"); return; }
    setBusy(true); setErr("");
    try { const v = await uploadVersion({ orgId, userId: user?.id, item, file, notes }); onSaved(v); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return <Modal title={`Upload v${(item.current_version || 0) + 1} of ${item.name}`} onClose={onClose} width={560} footer={<>{err && <span className="pk-err">{err}</span>}<span style={{ flex: 1 }} />
    <button className="hw-btn ghost" onClick={onClose}>Cancel</button><button className="hw-btn primary" disabled={busy} onClick={save}>{busy ? "Uploading…" : "Upload version"}</button></>}>
    <div className="pk-form">
      <div className="wide"><FilePick file={file} setFile={setFile} /></div>
      <label className="wide">What changed<textarea className="hw-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Fixed net weight, moved recycling mark, updated UPC" /></label>
      {prevOpen > 0 && <p className="pk-hint">v{item.current_version} has {prevOpen} open comment{prevOpen === 1 ? "" : "s"}. They stay on that version; resolve them there once this version addresses them.</p>}
      <p className="pk-hint">Reviewers on the current version are asked to review this one too.</p>
    </div>
  </Modal>;
}

// ───────────────────────── detail ─────────────────────────
function ItemDetail({ item: item0, programs, people, onBack, onChanged, onOpenProgram }) {
  const { orgId, user } = useAuth(); const me = user?.id;
  const [item, setItem] = useState(item0);
  const [versions, setVersions] = useState(null); const [comments, setComments] = useState([]); const [approvals, setApprovals] = useState([]);
  const [vid, setVid] = useState(null); const [cmpId, setCmpId] = useState(null);
  const [tab, setTab] = useState("comments"); const [zoom, setZoom] = useState(100);
  const [pinning, setPinning] = useState(true); const [draft, setDraft] = useState(null); const [active, setActive] = useState(null);
  const [upload, setUpload] = useState(false); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [{ data: it }, { data: vs }, { data: cs }] = await Promise.all([
        supabase.from("plm_pack_items").select("*").eq("id", item0.id).single(),
        supabase.from("plm_pack_versions").select("*").eq("item_id", item0.id).order("version", { ascending: false }),
        supabase.from("plm_pack_comments").select("*").eq("item_id", item0.id).order("created_at"),
      ]);
      const vids = (vs || []).map((v) => v.id);
      const { data: ap } = vids.length ? await supabase.from("plm_pack_approvals").select("*").in("version_id", vids) : { data: [] };
      if (!alive) return;
      if (it) setItem(it);
      setVersions(vs || []); setComments(cs || []); setApprovals(ap || []);
      setVid((cur) => (cur && (vs || []).some((v) => v.id === cur) ? cur : vs?.[0]?.id || null));
    })();
    return () => { alive = false; };
  }, [item0.id, tick]);

  const v = versions?.find((x) => x.id === vid) || null;
  const cmp = cmpId ? versions?.find((x) => x.id === cmpId) : null;
  const isLatest = v && versions?.[0]?.id === v.id;
  const numbered = useCallback((vId) => {
    let n = 0; return comments.filter((c) => c.version_id === vId).map((c) => (c.parent_id ? c : { ...c, n: ++n }));
  }, [comments]);
  const vComments = useMemo(() => (v ? numbered(v.id) : []), [v, numbered]);
  const cComments = useMemo(() => (cmp ? numbered(cmp.id) : []), [cmp, numbered]);
  const vApprovals = approvals.filter((a) => a.version_id === v?.id);
  const mine = vApprovals.find((a) => a.reviewer_id === me);
  const openOn = (vId) => comments.filter((c) => c.version_id === vId && !c.parent_id && !c.resolved).length;

  const touch = () => supabase.from("plm_pack_items").update({ updated_at: new Date().toISOString() }).eq("id", item.id);
  const setItemStatus = async (status) => { await supabase.from("plm_pack_items").update({ status, updated_at: new Date().toISOString() }).eq("id", item.id); reload(); onChanged?.(); };

  // Decisions: with named reviewers, the version's status follows all of them;
  // without, the first decision stands.
  const decide = async (decision, note) => {
    if (!v) return; const now = new Date().toISOString();
    if (mine) await supabase.from("plm_pack_approvals").update({ decision, note: note || null, decided_at: now }).eq("id", mine.id);
    else await supabase.from("plm_pack_approvals").insert({ org_id: orgId, version_id: v.id, reviewer_id: me, decision, note: note || null, decided_at: now });
    const next = [...vApprovals.filter((a) => a.reviewer_id !== me), { reviewer_id: me, decision }];
    const st = rollup(next);
    await supabase.from("plm_pack_versions").update({ status: st, decided_by: st === "in_review" ? null : me, decided_at: st === "in_review" ? null : now }).eq("id", v.id);
    if (isLatest && !["released", "archived"].includes(item.status)) await supabase.from("plm_pack_items").update({ status: st, updated_at: now }).eq("id", item.id);
    if (st === "changes_requested" && isLatest && item.program_id) callWork({ action: "scan", program_id: item.program_id });
    if (note) await supabase.from("plm_pack_comments").insert({ org_id: orgId, item_id: item.id, version_id: v.id, body: `${decision === "approved" ? "Approved" : "Requested changes"}: ${note}`, author_id: me, resolved: decision === "approved" });
    reload(); onChanged?.();
  };
  const addReviewer = async (rid) => {
    if (!v || !rid || vApprovals.some((a) => a.reviewer_id === rid)) return;
    await supabase.from("plm_pack_approvals").insert({ org_id: orgId, version_id: v.id, reviewer_id: rid, decision: "pending" });
    if (v.status === "approved") { await supabase.from("plm_pack_versions").update({ status: "in_review" }).eq("id", v.id); if (isLatest && item.status === "approved") await supabase.from("plm_pack_items").update({ status: "in_review" }).eq("id", item.id); }
    reload(); onChanged?.();
  };
  const removeReviewer = async (a) => { await supabase.from("plm_pack_approvals").delete().eq("id", a.id); reload(); };

  const addComment = async (body, pos, parent) => {
    if (!v || !body.trim()) return;
    await supabase.from("plm_pack_comments").insert({ org_id: orgId, item_id: item.id, version_id: v.id, parent_id: parent || null, page: pos?.page || 1, x: pos?.x ?? null, y: pos?.y ?? null, body: body.trim(), author_id: me });
    await touch(); setDraft(null); reload();
  };
  const resolve = async (c, resolved) => { await supabase.from("plm_pack_comments").update({ resolved, resolved_by: resolved ? me : null, updated_at: new Date().toISOString() }).eq("id", c.id); reload(); };
  const editComment = async (c, body) => { await supabase.from("plm_pack_comments").update({ body, updated_at: new Date().toISOString() }).eq("id", c.id); reload(); };
  const delComment = async (c) => { await supabase.from("plm_pack_comments").delete().eq("id", c.id); reload(); };

  const pick = (id) => { setActive(id); setTab("comments"); setTimeout(() => document.getElementById("pkc-" + id)?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 30); };
  const prog = programs.find((p) => p.id === item.program_id);

  return <div className="pk-detail">
    <div className="pk-dh">
      <button className="hw-btn ghost sm" onClick={onBack}><Icon name="chevL" size={14} />Packaging</button>
      <div className="pk-dh-t"><b>{item.name}</b><small>{[COMP[item.component] || item.component, item.market, item.sku, prog?.name].filter(Boolean).join(" · ")}</small></div>
      <StatusChip s={item.status} />
      <span style={{ flex: 1 }} />
      {v && <a className="hw-btn ghost sm" onClick={async (e) => { e.preventDefault(); window.open(await signedUrl(v.file_path), "_blank", "noopener"); }} href="#"><Icon name="download" size={14} />Download v{v.version}</a>}
      <button className="hw-btn primary sm" onClick={() => setUpload(true)}><Icon name="up" size={14} />Upload new version</button>
    </div>

    <div className="pk-dbody">
      <div className="pk-viewer">
        <div className="pk-vbar">
          {versions?.length > 0 && <select className="hw-input sm" value={vid || ""} onChange={(e) => { setVid(e.target.value); setDraft(null); setActive(null); if (e.target.value === cmpId) setCmpId(null); }}>
            {versions.map((x) => <option key={x.id} value={x.id}>v{x.version} · {STATUS[x.status]?.[0] || x.status} · {fmtD(x.created_at)}</option>)}</select>}
          {versions?.length > 1 && <select className="hw-input sm" value={cmpId || ""} onChange={(e) => setCmpId(e.target.value || null)}>
            <option value="">Compare with…</option>{versions.filter((x) => x.id !== vid).map((x) => <option key={x.id} value={x.id}>v{x.version}</option>)}</select>}
          <span style={{ flex: 1 }} />
          {v && <label className="pk-toggle" title="Click the artwork to pin a comment"><input type="checkbox" checked={pinning} onChange={(e) => { setPinning(e.target.checked); setDraft(null); }} />Click to comment</label>}
          <button className="hw-icb" title="Zoom out" onClick={() => setZoom((z) => Math.max(40, z - 20))}>−</button>
          <span className="pk-zoom">{zoom}%</span>
          <button className="hw-icb" title="Zoom in" onClick={() => setZoom((z) => Math.min(400, z + 20))}>+</button>
          <button className="hw-btn ghost sm" onClick={() => setZoom(100)}>Fit</button>
        </div>
        {versions === null ? <div className="pk-art-empty">Loading…</div> : <div className={"pk-canvas" + (cmp ? " split" : "")}>
          <div className="pk-pane">{cmp && <div className="pk-pane-h">v{v?.version} {isLatest ? "(latest)" : ""}</div>}
            <Artwork v={v} comments={vComments} activeId={active} zoom={zoom} pinning={pinning} draft={draft} onPick={pick} onPin={(pos) => { setDraft(pos); setTab("comments"); }} /></div>
          {cmp && <div className="pk-pane"><div className="pk-pane-h">v{cmp.version}<button className="hw-icb" onClick={() => setCmpId(null)} aria-label="Close compare"><Icon name="x" size={14} /></button></div>
            <Artwork v={cmp} comments={cComments} zoom={zoom} pinning={false} onPick={(id) => { setVid(cmp.id); setCmpId(v.id); pick(id); }} onPin={() => {}} /></div>}
        </div>}
      </div>

      <aside className="pk-side">
        <div className="hw-tabs pk-stabs">
          {[["comments", `Comments${v ? ` (${openOn(v.id)})` : ""}`], ["review", "Review"], ["versions", `Versions (${versions?.length || 0})`], ["details", "Details"]].map(([k, l]) =>
            <button key={k} className={"hw-tab" + (tab === k ? " on" : "")} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div className="pk-sbody">
          {tab === "comments" && <Comments v={v} list={vComments} people={people} me={me} draft={draft} setDraft={setDraft} pinning={pinning} active={active} setActive={setActive}
            onAdd={addComment} onResolve={resolve} onEdit={editComment} onDelete={delComment}
            prev={versions && v ? versions.find((x) => x.version < v.version) : null} prevOpen={versions && v ? openOn(versions.find((x) => x.version < v.version)?.id) : 0}
            onShowPrev={() => { const p = versions.find((x) => x.version < v.version); if (p) { setCmpId(v.id); setVid(p.id); } }} />}
          {tab === "review" && <Review v={v} isLatest={isLatest} item={item} approvals={vApprovals} people={people} me={me} onDecide={decide} onAdd={addReviewer} onRemove={removeReviewer} onItemStatus={setItemStatus} />}
          {tab === "versions" && <Versions versions={versions || []} current={vid} comments={comments} people={people} onView={(id) => { setVid(id); setCmpId(null); }} onCompare={(id) => setCmpId(id)} />}
          {tab === "details" && <Details item={item} programs={programs} people={people} onSaved={() => { reload(); onChanged?.(); }} onDeleted={onBack} onOpenProgram={onOpenProgram} versions={versions || []} />}
        </div>
      </aside>
    </div>
    {upload && <NewVersion item={item} prevOpen={versions?.[0] ? openOn(versions[0].id) : 0} onClose={() => setUpload(false)} onSaved={(nv) => { setUpload(false); setVid(nv.id); setCmpId(versions?.[0]?.id || null); reload(); onChanged?.(); }} />}
  </div>;
}

function Comments({ v, list, people, me, draft, setDraft, pinning, active, setActive, onAdd, onResolve, onEdit, onDelete, prev, prevOpen, onShowPrev }) {
  const [show, setShow] = useState("open"); const [text, setText] = useState(""); const [general, setGeneral] = useState("");
  const ta = useRef(null);
  useEffect(() => { if (draft) { setText(""); setTimeout(() => ta.current?.focus(), 20); } }, [draft]);
  if (!v) return <div className="pk-muted">Upload artwork to start the review.</div>;
  const roots = list.filter((c) => !c.parent_id);
  const shown = roots.filter((c) => show === "all" || (show === "open" ? !c.resolved : c.resolved));
  return <div className="pk-comments">
    {prevOpen > 0 && <button className="pk-note" onClick={onShowPrev}><Icon name="info" size={14} />v{prev.version} still has {prevOpen} open comment{prevOpen === 1 ? "" : "s"}. Compare and resolve them →</button>}
    {draft ? <div className="pk-draft">
      <small>New comment pinned on page {draft.page}</small>
      <textarea ref={ta} className="hw-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="What needs to change here?"
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onAdd(text, draft); if (e.key === "Escape") setDraft(null); }} />
      <div className="pk-row"><button className="hw-btn ghost sm" onClick={() => setDraft(null)}>Cancel</button><button className="hw-btn primary sm" disabled={!text.trim()} onClick={() => onAdd(text, draft)}>Comment</button></div>
    </div> : <div className="pk-hint">{pinning ? "Click anywhere on the artwork to pin a comment." : "Turn on “Click to comment” to pin comments to the artwork."}</div>}
    <div className="pk-row"><Seg value={show} options={[["open", `Open (${roots.filter((c) => !c.resolved).length})`], ["resolved", `Resolved (${roots.filter((c) => c.resolved).length})`], ["all", "All"]]} onChange={setShow} /></div>
    {!shown.length && <div className="pk-muted">{show === "open" ? "No open comments on this version." : "Nothing here."}</div>}
    {shown.map((c) => <Thread key={c.id} c={c} replies={list.filter((r) => r.parent_id === c.id)} people={people} me={me} active={active === c.id} onPick={() => setActive(c.id)}
      onReply={(b) => onAdd(b, null, c.id)} onResolve={onResolve} onEdit={onEdit} onDelete={onDelete} />)}
    <div className="pk-general">
      <textarea className="hw-input" rows={2} value={general} onChange={(e) => setGeneral(e.target.value)} placeholder="General comment on this version (not pinned)…" />
      <button className="hw-btn sm" disabled={!general.trim()} onClick={() => { onAdd(general, null); setGeneral(""); }}>Comment</button>
    </div>
  </div>;
}

function Body({ c, people, me, onEdit, onDelete }) {
  const [editing, setEditing] = useState(false); const [t, setT] = useState(c.body); const [sure, setSure] = useState(false);
  const own = c.author_id === me;
  return <div className="pk-body">
    <div className="pk-by"><Avatar person={people[c.author_id]} id={c.author_id} size={18} /><b>{nameOf(people, c.author_id)}</b><small>{ago(c.created_at)}{c.updated_at && c.updated_at !== c.created_at && !c.resolved ? " · edited" : ""}</small>
      {own && !editing && <span className="pk-own"><button onClick={() => { setT(c.body); setEditing(true); }}>Edit</button><button className={sure ? "danger" : ""} onClick={() => (sure ? onDelete(c) : setSure(true))} onBlur={() => setSure(false)}>{sure ? "Confirm delete" : "Delete"}</button></span>}</div>
    {editing ? <div><textarea className="hw-input" rows={2} value={t} onChange={(e) => setT(e.target.value)} />
      <div className="pk-row"><button className="hw-btn ghost sm" onClick={() => setEditing(false)}>Cancel</button><button className="hw-btn primary sm" disabled={!t.trim()} onClick={() => { onEdit(c, t.trim()); setEditing(false); }}>Save</button></div></div>
      : <p>{c.body}</p>}
  </div>;
}

function Thread({ c, replies, people, me, active, onPick, onReply, onResolve, onEdit, onDelete }) {
  const [r, setR] = useState(""); const [replying, setReplying] = useState(false);
  return <div id={"pkc-" + c.id} className={"pk-thread" + (active ? " on" : "") + (c.resolved ? " done" : "")} onClick={onPick}>
    <div className="pk-th-h">{c.x != null ? <span className={"pk-num" + (c.resolved ? " done" : "")}>{c.n}</span> : <span className="pk-num gen">•</span>}
      <span style={{ flex: 1 }} />
      <button className="hw-btn ghost sm" onClick={(e) => { e.stopPropagation(); onResolve(c, !c.resolved); }}><Icon name={c.resolved ? "undo" : "check"} size={13} />{c.resolved ? "Reopen" : "Resolve"}</button></div>
    <Body c={c} people={people} me={me} onEdit={onEdit} onDelete={onDelete} />
    {replies.map((x) => <div key={x.id} className="pk-reply"><Body c={x} people={people} me={me} onEdit={onEdit} onDelete={onDelete} /></div>)}
    {replying ? <div className="pk-reply" onClick={(e) => e.stopPropagation()}><textarea className="hw-input" rows={2} autoFocus value={r} onChange={(e) => setR(e.target.value)} placeholder="Reply…" />
      <div className="pk-row"><button className="hw-btn ghost sm" onClick={() => setReplying(false)}>Cancel</button><button className="hw-btn primary sm" disabled={!r.trim()} onClick={() => { onReply(r); setR(""); setReplying(false); }}>Reply</button></div></div>
      : <button className="pk-link" onClick={(e) => { e.stopPropagation(); setReplying(true); }}>Reply</button>}
  </div>;
}

function Review({ v, isLatest, item, approvals, people, me, onDecide, onAdd, onRemove, onItemStatus }) {
  const [note, setNote] = useState(""); const [who, setWho] = useState("");
  if (!v) return <div className="pk-muted">Upload artwork to start the review.</div>;
  const mine = approvals.find((a) => a.reviewer_id === me);
  const D = { pending: ["Waiting", "slate"], approved: ["Approved", "green"], changes_requested: ["Changes requested", "coral"] };
  return <div className="pk-review">
    <div className="pk-rv-h"><b>v{v.version}</b><StatusChip s={v.status} />{!isLatest && <small>Not the latest version</small>}</div>
    {v.notes && <p className="pk-vnotes">{v.notes}</p>}
    <div className="pk-sec">Reviewers</div>
    {!approvals.length && <div className="pk-muted">No reviewers named. Anyone's decision sets the status; add reviewers to require each of them.</div>}
    {approvals.map((a) => <div key={a.id} className="pk-rv">
      <Avatar person={people[a.reviewer_id]} id={a.reviewer_id} size={22} /><span className="pk-rv-n"><b>{nameOf(people, a.reviewer_id)}</b>{a.decided_at && <small>{ago(a.decided_at)}{a.note ? ` · ${a.note}` : ""}</small>}</span>
      <Chip t={D[a.decision]?.[1]}>{D[a.decision]?.[0] || a.decision}</Chip>
      {a.decision === "pending" && <button className="hw-icb" aria-label="Remove reviewer" onClick={() => onRemove(a)}><Icon name="x" size={13} /></button>}
    </div>)}
    <div className="pk-row"><select className="hw-input sm" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Add a reviewer…</option>
      {Object.values(people).filter((p) => !approvals.some((a) => a.reviewer_id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.display_name || p.email}</option>)}</select>
      <button className="hw-btn sm" disabled={!who} onClick={() => { onAdd(who); setWho(""); }}>Add</button></div>

    <div className="pk-sec">Your decision{mine?.decided_at ? ` (${mine.decision === "approved" ? "approved" : "changes requested"} ${ago(mine.decided_at)})` : ""}</div>
    <textarea className="hw-input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note (added to the comments)" />
    <div className="pk-row">
      <button className="hw-btn sm pk-chg" onClick={() => { onDecide("changes_requested", note); setNote(""); }}><Icon name="alert" size={13} />Request changes</button>
      <button className="hw-btn primary sm" onClick={() => { onDecide("approved", note); setNote(""); }}><Icon name="check" size={13} />Approve v{v.version}</button>
    </div>

    {isLatest && <>
      <div className="pk-sec">Artwork status</div>
      <div className="pk-row">
        {item.status === "approved" && <button className="hw-btn sm" onClick={() => onItemStatus("released")}><Icon name="send" size={13} />Mark released to print</button>}
        {item.status === "released" && <button className="hw-btn ghost sm" onClick={() => onItemStatus("approved")}>Undo release</button>}
        {item.status !== "archived" ? <button className="hw-btn ghost sm" onClick={() => onItemStatus("archived")}><Icon name="archive" size={13} />Archive</button>
          : <button className="hw-btn ghost sm" onClick={() => onItemStatus(v.status === "superseded" ? "in_review" : v.status)}>Restore</button>}
      </div>
    </>}
  </div>;
}

function Versions({ versions, current, comments, people, onView, onCompare }) {
  if (!versions.length) return <div className="pk-muted">No versions yet.</div>;
  return <div className="pk-versions">{versions.map((x) => {
    const roots = comments.filter((c) => c.version_id === x.id && !c.parent_id);
    return <div key={x.id} className={"pk-ver" + (x.id === current ? " on" : "")}>
      <div className="pk-ver-h"><b>v{x.version}</b><StatusChip s={x.status} /><span style={{ flex: 1 }} /><small>{fmtD(x.created_at)}</small></div>
      <small className="pk-muted">{nameOf(people, x.created_by)} · {x.file_name}{x.size_bytes ? ` · ${(x.size_bytes / 1048576).toFixed(1)} MB` : ""}</small>
      {x.notes && <p>{x.notes}</p>}
      <div className="pk-row"><small className="pk-muted">{roots.length} comment{roots.length === 1 ? "" : "s"}{roots.length ? ` · ${roots.filter((c) => !c.resolved).length} open` : ""}</small><span style={{ flex: 1 }} />
        {x.id !== current && <><button className="hw-btn ghost sm" onClick={() => onCompare(x.id)}>Compare</button><button className="hw-btn sm" onClick={() => onView(x.id)}>View</button></>}</div>
    </div>;
  })}</div>;
}

function Details({ item, programs, people, versions, onSaved, onDeleted, onOpenProgram }) {
  const [f, setF] = useState(() => ({ name: item.name, program_id: item.program_id || "", sku: item.sku || "", component: item.component, market: item.market || "", owner_id: item.owner_id || "", due_date: item.due_date ? String(item.due_date).slice(0, 10) : "", notes: item.notes || "" }));
  const [busy, setBusy] = useState(false); const [sure, setSure] = useState(false); const [saved, setSaved] = useState(false);
  const set = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); setSaved(false); };
  const save = async () => {
    if (!f.name.trim()) return; setBusy(true);
    await supabase.from("plm_pack_items").update({ name: f.name.trim(), program_id: f.program_id || null, sku: f.sku || null, component: f.component, market: f.market || null, owner_id: f.owner_id || null, due_date: f.due_date || null, notes: f.notes || null, updated_at: new Date().toISOString() }).eq("id", item.id);
    setBusy(false); setSaved(true); onSaved();
  };
  const del = async () => {
    if (!sure) { setSure(true); return; }
    const paths = versions.map((x) => x.file_path).filter(Boolean);
    await supabase.from("plm_pack_items").delete().eq("id", item.id);
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
    onDeleted();
  };
  const prog = programs.find((p) => p.id === item.program_id);
  return <div className="pk-form one">
    <label>Name<input className="hw-input" value={f.name} onChange={set("name")} /></label>
    <label>Component<select className="hw-input" value={f.component} onChange={set("component")}>{COMPONENTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
    <label>Market<select className="hw-input" value={f.market} onChange={set("market")}><option value="">—</option>{MARKETS.map((m) => <option key={m}>{m}</option>)}</select></label>
    <label>Program<select className="hw-input" value={f.program_id} onChange={set("program_id")}><option value="">— Not linked —</option>{programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {prog && onOpenProgram && <button className="pk-link" onClick={() => onOpenProgram(prog)}>Open {prog.name} →</button>}
    <label>SKU<input className="hw-input" value={f.sku} onChange={set("sku")} /></label>
    <label>Owner<select className="hw-input" value={f.owner_id} onChange={set("owner_id")}><option value="">—</option>{Object.values(people).map((p) => <option key={p.id} value={p.id}>{p.display_name || p.email}</option>)}</select></label>
    <label>Due<input className="hw-input" type="date" value={f.due_date} onChange={set("due_date")} /></label>
    <label>Notes<textarea className="hw-input" rows={3} value={f.notes} onChange={set("notes")} /></label>
    <div className="pk-row"><button className="hw-btn primary sm" disabled={busy || !f.name.trim()} onClick={save}>{busy ? "Saving…" : saved ? "Saved" : "Save details"}</button></div>
    <div className="pk-sec">Danger zone</div>
    <button className={"hw-btn sm" + (sure ? " danger" : " ghost")} onClick={del} onBlur={() => setSure(false)}><Icon name="trash" size={13} />{sure ? `Click again to delete this artwork and all ${versions.length} version${versions.length === 1 ? "" : "s"}` : "Delete artwork"}</button>
  </div>;
}

export const PK_CSS = `
.pk{flex:1;overflow:auto;padding:16px 24px 40px;display:flex;flex-direction:column;gap:14px;min-height:0}
.pk.embedded{padding:4px 0 24px;overflow:visible}
.pk-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.pk-top>div{flex:1;min-width:220px;display:flex;flex-direction:column;gap:2px}.pk-top b{font-size:16px}.pk-top span{font-size:13px;color:var(--ink3)}
.pk-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.pk-stat{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:10px 14px;background:var(--surface);border:1px solid var(--line);border-radius:12px;font:inherit;color:var(--ink);cursor:pointer;text-align:left}
.pk-stat b{font-size:20px;font-variant-numeric:tabular-nums}.pk-stat span{font-size:12px;color:var(--ink3)}.pk-stat.on{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.pk-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pk-empty{padding:28px;text-align:center;color:var(--ink3);font-size:13.5px;background:var(--surface);border:1px dashed var(--line);border-radius:14px;display:flex;flex-direction:column;align-items:center;gap:8px}
.pk-empty b{color:var(--ink);font-size:14.5px}.pk-empty p{margin:0;max-width:52ch;line-height:1.5}
.pk-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
.pk-card{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden;padding:0;font:inherit;color:var(--ink);text-align:left;cursor:pointer;transition:border-color .15s,box-shadow .15s}
.pk-card:hover{border-color:var(--accent);box-shadow:0 2px 12px rgba(0,0,0,.06)}
.pk-thumb{aspect-ratio:4/3;background:repeating-conic-gradient(var(--surface2,#f3f4f6) 0 25%,transparent 0 50%) 0 0/16px 16px;display:flex;align-items:center;justify-content:center;overflow:hidden;border-bottom:1px solid var(--line)}
.pk-thumb img{max-width:100%;max-height:100%;object-fit:contain}
.pk-thumb.empty{flex-direction:column;gap:6px;color:var(--ink3);background:var(--surface2,#f6f7f9);padding:10px}.pk-thumb.empty small{font-size:11.5px;text-align:center;word-break:break-all}
.pk-card-b{padding:10px 12px 12px;display:flex;flex-direction:column;gap:3px;min-width:0}
.pk-card-b>b{font-size:13.5px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.pk-card-b>small{font-size:11.5px;color:var(--ink3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pk-prog{color:var(--ink2)!important}
.pk-card-f{display:flex;align-items:center;gap:6px;margin-top:6px}
.pk-v{font-size:11.5px;font-weight:600;color:var(--ink2);background:var(--surface2,#f3f4f6);padding:2px 6px;border-radius:6px}
.pk-cc{display:inline-flex;align-items:center;gap:3px;font-size:11.5px;color:var(--coral)}
.pk-detail{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0}
.pk-dh{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.pk-dh-t{display:flex;flex-direction:column;min-width:0}.pk-dh-t b{font-size:16px}.pk-dh-t small{font-size:12px;color:var(--ink3)}
.pk-dbody{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:12px;flex:1;min-height:560px}
.pk-viewer{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-radius:14px;min-width:0;min-height:0;overflow:hidden}
.pk-vbar{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.pk-vbar .hw-input.sm,.pk-row .hw-input.sm{height:30px;padding:0 8px;font-size:12.5px;width:auto;max-width:240px}
.pk-zoom{font-size:12px;color:var(--ink3);min-width:38px;text-align:center;font-variant-numeric:tabular-nums}
.pk-toggle{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;color:var(--ink2);margin-right:6px;cursor:pointer}
.pk-canvas{flex:1;overflow:auto;background:var(--surface2,#f3f4f6);padding:16px;min-height:0}
.pk-canvas.split{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pk-pane{min-width:0;overflow:auto}
.pk-pane-h{display:flex;align-items:center;justify-content:space-between;font-size:12px;font-weight:600;color:var(--ink2);margin-bottom:6px}
.pk-pages{margin:0 auto;display:flex;flex-direction:column;gap:14px;max-width:none}
.pk-page{position:relative;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.12);line-height:0}
.pk-page.pin{cursor:crosshair}
.pk-page img{width:100%;height:auto;display:block;user-select:none}
.pk-pageno{position:absolute;bottom:6px;right:8px;font-size:11px;line-height:1;background:rgba(0,0,0,.55);color:#fff;padding:3px 6px;border-radius:5px}
.pk-pin{position:absolute;transform:translate(-50%,-100%);min-width:24px;height:24px;padding:0 6px;border-radius:12px 12px 12px 2px;background:var(--coral,#e4572e);color:#fff;border:2px solid #fff;font:600 11.5px/20px var(--sans,inherit);cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.3);z-index:2}
.pk-pin.done{background:var(--slate,#64748b);opacity:.75}.pk-pin.on{background:var(--accent);transform:translate(-50%,-100%) scale(1.2);z-index:3}
.pk-pin.draft{background:var(--accent);pointer-events:none}
.pk-art-empty{padding:40px 20px;text-align:center;color:var(--ink3);font-size:13px;display:flex;flex-direction:column;align-items:center;gap:10px;line-height:1.5}
.pk-side{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-radius:14px;min-height:0;overflow:hidden}
.pk-stabs{padding:0 8px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.pk-sbody{flex:1;overflow:auto;padding:12px;min-height:0}
.pk-comments,.pk-review,.pk-versions{display:flex;flex-direction:column;gap:10px}
.pk-row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.pk-hint{font-size:12px;color:var(--ink3);line-height:1.45;margin:0}
.pk-muted{font-size:12.5px;color:var(--ink3)}
.pk-note{display:flex;gap:6px;align-items:flex-start;text-align:left;font:inherit;font-size:12.5px;color:var(--amber);background:var(--amber-soft);border:none;border-radius:8px;padding:8px 10px;cursor:pointer}
.pk-draft{display:flex;flex-direction:column;gap:6px;padding:10px;border:1px solid var(--accent);border-radius:10px;box-shadow:0 0 0 3px var(--accent-soft)}
.pk-draft small{font-size:11.5px;color:var(--ink3)}
.pk-thread{border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:6px;cursor:pointer}
.pk-thread.on{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}.pk-thread.done{opacity:.75}
.pk-th-h{display:flex;align-items:center;gap:6px}
.pk-num{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;border-radius:11px;background:var(--coral,#e4572e);color:#fff;font-size:11.5px;font-weight:600;padding:0 6px}
.pk-num.done{background:var(--slate,#64748b)}.pk-num.gen{background:var(--surface2,#eef0f3);color:var(--ink3)}
.pk-body p{margin:3px 0 0;font-size:13px;line-height:1.5;white-space:pre-wrap;word-break:break-word}
.pk-by{display:flex;align-items:center;gap:6px;font-size:12px}.pk-by small{color:var(--ink3)}
.pk-own{margin-left:auto;display:flex;gap:6px}.pk-own button{background:none;border:none;padding:0;font:inherit;font-size:11.5px;color:var(--ink3);cursor:pointer}.pk-own button:hover{color:var(--ink)}.pk-own button.danger{color:var(--coral)}
.pk-reply{margin-left:14px;padding-left:10px;border-left:2px solid var(--line);display:flex;flex-direction:column;gap:6px}
.pk-link{align-self:flex-start;background:none;border:none;padding:0;font:inherit;font-size:12px;color:var(--accent-ink);cursor:pointer}
.pk-general{display:flex;flex-direction:column;gap:6px;align-items:flex-end;border-top:1px solid var(--line);padding-top:10px;margin-top:4px}
.pk-rv-h{display:flex;align-items:center;gap:8px}.pk-rv-h b{font-size:15px}.pk-rv-h small{font-size:12px;color:var(--amber)}
.pk-vnotes{margin:0;font-size:13px;color:var(--ink2);line-height:1.5;background:var(--surface2,#f6f7f9);padding:8px 10px;border-radius:8px}
.pk-sec{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--ink3);margin-top:8px}
.pk-rv{display:flex;align-items:center;gap:8px}.pk-rv-n{flex:1;display:flex;flex-direction:column;min-width:0}.pk-rv-n b{font-size:13px}.pk-rv-n small{font-size:11.5px;color:var(--ink3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pk-chg{color:var(--coral)!important}
.pk-ver{border:1px solid var(--line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:4px}.pk-ver.on{border-color:var(--accent)}
.pk-ver-h{display:flex;align-items:center;gap:8px}.pk-ver-h small{font-size:11.5px;color:var(--ink3)}.pk-ver p{margin:2px 0;font-size:12.5px;line-height:1.45;color:var(--ink2)}
.pk-form{display:grid;grid-template-columns:1fr 1fr;gap:10px}.pk-form.one{grid-template-columns:1fr}
.pk-form label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--ink2);font-weight:500}.pk-form .wide{grid-column:1/-1}
.pk-drop{display:flex;align-items:center;gap:8px;padding:16px;border:1.5px dashed var(--line);border-radius:10px;font-size:13px;color:var(--ink2);cursor:pointer}.pk-drop.over{border-color:var(--accent);background:var(--accent-soft)}
.pk-err{font-size:12.5px;color:var(--coral)}
@media (max-width:980px){.pk-dbody{grid-template-columns:1fr}.pk-side{max-height:none}.pk-canvas.split{grid-template-columns:1fr}}
@media (max-width:640px){.pk{padding:12px 16px 32px}.pk-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.pk-form{grid-template-columns:1fr}}
`;
