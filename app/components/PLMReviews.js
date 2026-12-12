"use client";
// PLM → Reviews: what customers say about our products and competitors', turned into
// product opportunities. Cards per product (ours and competitors'), reviews from
// Bazaarvoice, CSV exports, AI web research and Gorgias support tickets, an AI read-out per card, and a
// category scan that compares everyone and proposes new products and iterations.
import { useState, useEffect, useMemo, useCallback } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { callReviews, getSupportHookInfo } from "../lib/rdAdvisor";
import { buildReviewReportHtml, openReviewReport } from "../lib/reviewReport";
import { buildProductReportHtml, buildCategoryReportHtml, openProductReport } from "../lib/productReport";
import { Icon, Chip, Modal, Seg } from "./work/ui";
import { LabProductPanel } from "./PLMLab";
import { SurveyPanel, SurveyCompare, SurveyButton, SurveyChip, SV_CSS } from "./PLMSurveys";
import { rescoreSurvey } from "../lib/surveyParse";

export const REVIEW_CATS = [
  ["laundry_sheets", "Laundry sheets"], ["laundry_detergent", "Laundry detergent"], ["dish_tabs", "Dish tabs"], ["stain_remover", "Stain remover"],
  ["toilet", "Toilet tablets"], ["multi_surface", "Multi-surface"], ["scent_booster", "Scent booster"], ["other", "Other"],
];
const CAT_LABEL = Object.fromEntries(REVIEW_CATS);
const SRC_LABEL = { cx: "Support (Gorgias)", bazaarvoice: "Bazaarvoice", amazon: "Amazon", walmart: "Walmart", target: "Target", web: "Web", csv: "CSV", survey: "Survey" };
const ATTR_LABEL = { cleaning: "Cleaning", stain_removal: "Stain removal", dissolving: "Dissolving", residue: "Residue", scent: "Scent", skin_sensitivity: "Skin / sensitivity", fabric_care: "Fabric care", ease_of_use: "Ease of use", packaging: "Packaging", value: "Value", eco: "Eco credentials", consistency: "Consistency", subscription_shipping: "Subscription & shipping" };
const OPP_TYPE = { new_product: ["New product", "teal"], iterate: ["Iterate ours", "blue"], claim: ["Claim", "purple"], packaging: ["Packaging", "amber"], price: ["Price", "green"], positioning: ["Positioning", "slate"] };
const ago = (d) => { if (!d) return ""; const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
const scoreCol = (v) => v == null ? "var(--ink4,#9aa)" : v >= 4.2 ? "var(--green)" : v >= 3.4 ? "var(--accent)" : v >= 2.6 ? "var(--amber)" : "var(--coral)";
const stars = (r) => r == null ? "–" : `${Number(r).toFixed(1)}★`;
// An ASIN from an ASIN or any Amazon product link.
export const parseAsin = (v) => { const t = String(v || "").trim(); if (/^[A-Za-z0-9]{10}$/.test(t)) return t.toUpperCase(); const m = t.match(/(?:\/dp\/|\/gp\/product\/|\/product-reviews\/|\/gp\/aw\/d\/|[?&]asin=)([A-Za-z0-9]{10})(?=[/?&#]|$)/i); return m ? m[1].toUpperCase() : null; };
// Roughly how many Amazon reviews sit behind the topics: Amazon gives each topic's
// mentions and its share of that side's reviews, so mentions ÷ share ≈ reviews.
export const azReviews = (ai) => { if (!ai) return null; const side = (list) => Math.max(0, ...(list || []).filter((t) => t.mentions && t.share).map((t) => t.mentions / (t.share / 100))); const n = Math.round(side(ai.negative) + side(ai.positive)); return n || null; };
const approx = (n) => n == null ? "" : n >= 1000 ? `~${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `~${n}`;
const amazonUrl = (asin) => `https://www.amazon.com/dp/${asin}`;
const fmtDate = (d) => d ? new Date(d + "T00:00:00").toLocaleDateString(undefined, { month: "short", year: "numeric" }) : "";

const CSS = `
.rv{flex:1;overflow:auto;padding:16px 24px 40px;display:flex;flex-direction:column;gap:16px;container:rv / inline-size}
.rv-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rv-cats{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;max-width:100%}
.rv-cat{height:34px;padding:0 12px;border-radius:17px;border:1px solid var(--line);background:var(--surface);font:inherit;font-size:13px;color:var(--ink2);cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.rv-cat.on{background:var(--ink);color:var(--surface);border-color:var(--ink);font-weight:650}
.rv-cat small{font-size:11px;opacity:.7}
.rv-sup{display:flex;gap:10px;align-items:center;padding:10px 14px;border:1px solid var(--line);border-radius:12px;background:var(--surface);font-size:12.8px;line-height:1.5;flex-wrap:wrap}
.rv-sup.muted{color:var(--ink3)}
.rv-sup>svg{flex:none;color:var(--ink3)}
.rv-sup>span{flex:1;min-width:0}
.rv-link{border:none;background:none;padding:0;font:inherit;color:var(--accent-ink);cursor:pointer;text-decoration:underline}
.rv-card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px 18px;min-width:0}
.rv-h{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;margin-bottom:10px;flex-wrap:wrap}
.rv-h .sp{flex:1}
.rv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}
.rv-p{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px;cursor:pointer;min-width:0;text-align:left;font:inherit;color:inherit}
.rv-p:hover{border-color:var(--line2)}
.rv-p.ours{border-color:color-mix(in srgb,var(--accent) 45%,var(--line));background:color-mix(in srgb,var(--accent) 4%,var(--surface))}
.rv-p h4{margin:0;font-size:14.5px;font-weight:650;line-height:1.3}
.rv-p .brand{font-size:11.5px;color:var(--ink3);font-weight:650;letter-spacing:.04em;text-transform:uppercase}
.rv-meta{display:flex;gap:10px;flex-wrap:wrap;font-size:12px;color:var(--ink3)}
.rv-chips{display:flex;gap:5px;flex-wrap:wrap}
.rv-opps{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}
.rv-opp{border:1px solid var(--line);border-radius:12px;padding:13px 14px;display:flex;flex-direction:column;gap:7px;min-width:0}
.rv-opp h4{margin:0;font-size:14.5px;font-weight:650}
.rv-opp p{margin:0;font-size:12.8px;color:var(--ink2);line-height:1.45}
.rv-q{font-size:12.3px;color:var(--ink2);border-left:2px solid var(--line2);padding-left:8px;font-style:italic}
.rv-mx{overflow-x:auto}
.rv-mx table{border-collapse:collapse;font-size:12.5px;width:100%}
.rv-mx th,.rv-mx td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:center;white-space:nowrap}
.rv-mx th:first-child,.rv-mx td:first-child{text-align:left;position:sticky;left:0;background:var(--surface)}
.rv-mx th{font-size:11.5px;color:var(--ink3);font-weight:600;max-width:140px;white-space:normal;vertical-align:bottom}
.rv-sc{display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:24px;border-radius:6px;color:#fff;font-weight:700;font-size:12px}
.rv-bar2{height:6px;border-radius:3px;background:var(--sunken);overflow:hidden;flex:1}
.rv-bar2 i{display:block;height:100%;border-radius:3px}
.rv-rev{padding:10px 0;border-top:1px solid var(--line);font-size:13px}
.rv-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.pm{display:flex;flex-direction:column;gap:16px}
.pm-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pm-links{display:flex;gap:10px;flex-wrap:wrap;font-size:12.5px}.pm-links a{color:var(--accent-ink)}
.pm-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.pm-stats>div{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:2px;min-width:0}
.pm-stats small{font-size:11px;color:var(--ink3);text-transform:uppercase;letter-spacing:.05em;font-weight:650}.pm-stats b{font-size:22px;font-weight:750;font-variant-numeric:tabular-nums}.pm-stats span{font-size:12.5px;color:var(--ink2);line-height:1.4}
.pm-summary{margin:0;font-size:15px;line-height:1.65;max-width:78ch;color:var(--ink)}
.pm-empty{font-size:13.5px;color:var(--ink2);padding:10px 0}
.pm-two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.pm-card{border:1px solid var(--line);border-radius:14px;padding:16px 18px;min-width:0;background:var(--surface)}
.pm-card h4{margin:0 0 12px;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink3);font-weight:700}.pm-card h4 span{text-transform:none;letter-spacing:0;font-weight:500;margin-left:6px}
.pm-note{margin:-4px 0 14px;font-size:12.8px;line-height:1.5;color:var(--ink2);background:var(--sunken);border-radius:10px;padding:9px 12px;max-width:none}
.pm-theme{padding:10px 0;border-top:1px solid var(--line)}.pm-theme:first-of-type{border-top:none;padding-top:0}
.pm-theme-h{display:flex;gap:10px;align-items:baseline;font-size:13.5px;line-height:1.4}.pm-theme-h b{flex:1;font-weight:650}.pm-theme-h span{font-size:12px;color:var(--ink3);font-variant-numeric:tabular-nums}
.pm-theme .rv-q{margin-top:6px;line-height:1.45}
.pm-meter{height:6px;border-radius:3px;background:var(--sunken);overflow:hidden;margin:6px 0 2px}.pm-meter i{display:block;height:100%;border-radius:3px}.pm-meter.thin{height:4px}
.pm-attrs{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px 22px}
.pm-attr{padding:4px 0 10px;border-bottom:1px solid var(--line);min-width:0}
.pm-attr-h{display:flex;align-items:baseline;gap:8px}.pm-attr-h b{flex:1;font-size:13.5px;font-weight:650}
.pm-score{font-size:17px;font-weight:750;font-variant-numeric:tabular-nums}.pm-score small{font-size:11px;color:var(--ink3);font-weight:500;margin-left:1px}
.pm-ev{font-size:12.5px;color:var(--ink2);line-height:1.5;margin-top:4px}.pm-ev em{font-style:normal;font-weight:650;color:var(--ink3);margin-right:6px}
.pm-list{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:7px;font-size:13.5px;line-height:1.5}
.pm-ideas{display:flex;flex-direction:column;gap:14px}
.pm-idea{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px}
.pm-n{width:24px;height:24px;border-radius:12px;background:var(--accent-soft);color:var(--accent-ink);font-size:12px;font-weight:700;display:flex;align-items:center;justify-content:center}
.pm-idea b{display:block;font-size:14px;line-height:1.45;font-weight:650}.pm-idea p{margin:4px 0 0;font-size:13.3px;line-height:1.6;color:var(--ink2);max-width:90ch}
.pm-evq{margin-top:8px;font-size:12.3px;color:var(--ink3);border-left:2px solid var(--line2);padding-left:9px;line-height:1.5;font-style:italic}
.pm-revs{max-height:560px;overflow:auto}.pm.full .pm-revs{max-height:none}
.rv-rev.excl{background:color-mix(in srgb,var(--amber) 7%,transparent)}
.pm-rm{border:none;background:none;color:var(--ink3);cursor:pointer;padding:2px 4px;border-radius:6px;font:inherit;font-size:12px;display:inline-flex;align-items:center}.pm-rm:hover{color:var(--coral);background:var(--coral-soft)}.pm-rm.on{color:var(--coral);font-weight:650}
.pm-warn{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--amber-soft);color:var(--ink);border-radius:10px;padding:9px 12px;font-size:13px;margin-bottom:10px}.pm-warn span{flex:1;min-width:200px}
.pm-ok{background:var(--green-soft);border-radius:10px;padding:8px 12px;font-size:13px;margin-bottom:10px}
.pm.full .pm-summary{font-size:16px}
.az-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:4px}.az-h h4{margin:0}.az-h .sp{flex:1}
.az-sub{font-size:12.5px;color:var(--ink3);margin-bottom:12px;line-height:1.5}
.az-t{padding:10px 0;border-top:1px solid var(--line)}.az-t:first-child{border-top:none;padding-top:2px}
.az-th{display:flex;gap:8px;align-items:baseline;font-size:13.5px}.az-th b{flex:1;font-weight:650;min-width:0}
.az-n{font-size:12px;color:var(--ink3);font-variant-numeric:tabular-nums;white-space:nowrap}
.az-imp{font-size:11.5px;font-weight:700;border-radius:6px;padding:1px 6px;font-variant-numeric:tabular-nums;white-space:nowrap}
.az-imp.neg{background:var(--coral-soft);color:var(--coral)}.az-imp.pos{background:var(--green-soft);color:var(--green)}
.az-cmp{font-size:11.5px;color:var(--ink3);margin-top:2px}
.az-subs{display:flex;gap:4px;flex-wrap:wrap;margin-top:6px}.az-subs span{font-size:11.5px;background:var(--sunken);border-radius:6px;padding:2px 7px;color:var(--ink2)}
.az-empty{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px;color:var(--ink2)}.az-empty span{flex:1;min-width:220px;line-height:1.5}
.az-add{display:flex;flex-direction:column;gap:12px}
.az-big{height:44px;font-size:15px}
.az-hint{font-size:12.5px;color:var(--ink3);line-height:1.5}
.az-who{display:flex;gap:6px}
.az-row{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.az-row:first-child{border-top:none}
.az-row small{display:block;font-size:12px;color:var(--ink3)}
@container rv (max-width:640px){.az-row{grid-template-columns:minmax(0,1fr)}}
@container rv (max-width:760px){.pm-two,.pm-stats{grid-template-columns:minmax(0,1fr)}}
@media (max-width:760px){.pm-two,.pm-stats{grid-template-columns:minmax(0,1fr)}}
@container rv (max-width:760px){.rv{padding:12px 14px 30px}.rv-two{grid-template-columns:minmax(0,1fr)}}
`;

function useReviewData(orgId) {
  const [products, setProducts] = useState(null); const [stats, setStats] = useState({}); const [runs, setRuns] = useState([]); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    if (!orgId) return; let alive = true;
    (async () => {
      const [p, st, r] = await Promise.all([
        supabase.from("plm_review_products").select("*").eq("org_id", orgId).order("is_ours", { ascending: false }).order("name"),
        supabase.from("plm_review_product_stats").select("*").eq("org_id", orgId),
        supabase.from("plm_agent_runs").select("id,kind,status,title,input,result,error,created_at,finished_at").eq("org_id", orgId).like("kind", "review_%").order("created_at", { ascending: false }).limit(60),
      ]);
      if (!alive) return;
      // Surveys are summarised once at import; re-score them with the current rules and
      // save any that change (e.g. a misspelt "Disatisfied" that used to drop out of the base).
      const prods = (p.error ? [] : p.data || []).map((x) => {
        if (!(x.surveys || []).length) return x;
        const re = x.surveys.map(rescoreSurvey);
        if (JSON.stringify(re) === JSON.stringify(x.surveys)) return x;
        supabase.from("plm_review_products").update({ surveys: re }).eq("id", x.id).then(() => null, () => null);
        return { ...x, surveys: re };
      });
      setProducts(prods); setStats(Object.fromEntries((st.data || []).map((x) => [x.product_id, x]))); setRuns(r.data || []);
    })();
    return () => { alive = false; };
  }, [orgId, tick]);
  return { products, stats, runs, reload };
}

// Programs tied to a review category: linked to a card in it (directly or via links), or named for it.
const CAT_WORDS = { laundry_sheets: ["laundry sheet", "detergent sheet"], laundry_detergent: ["laundry detergent", "liquid detergent", "laundry pod"], dish_tabs: ["dish", "dishwasher"], stain_remover: ["stain"], toilet: ["toilet"], multi_surface: ["multi-surface", "multi surface", "all-purpose", "all purpose", "surface clean", "hocl", "hypochlorous"], scent_booster: ["scent booster", "scent bead"], other: [] };
async function categoryPrograms(cat, cards, programs) {
  const ids = new Set(cards.map((p) => p.program_id).filter(Boolean));
  if (cards.length) { const { data } = await supabase.from("plm_program_review_links").select("program_id").in("product_id", cards.map((p) => p.id)); (data || []).forEach((l) => ids.add(l.program_id)); }
  const words = CAT_WORDS[cat] || [];
  const why = (g) => { const linked = ids.has(g.id); const nm = words.some((w) => String(g.name || "").toLowerCase().includes(w)); return linked ? "linked to a review card here" : nm ? "named for this category" : null; };
  const list = programs.map((g) => ({ ...g, why: why(g) })).filter((g) => g.why);
  if (!list.length) return [];
  const { data: projects } = await supabase.from("projects").select("id,plm_program_id").in("plm_program_id", list.map((g) => g.id)).is("deleted_at", null);
  const pids = (projects || []).map((x) => x.id);
  const { data: tasks } = pids.length ? await supabase.from("tasks").select("project_id,status,due_date").in("project_id", pids).is("parent_task_id", null).is("deleted_at", null) : { data: [] };
  const today = new Date().toISOString().slice(0, 10);
  return list.map((g) => { const mine = (projects || []).filter((x) => x.plm_program_id === g.id).map((x) => x.id); const t = (tasks || []).filter((x) => mine.includes(x.project_id));
    const done = t.filter((x) => x.status === "done" || x.status === "cancelled").length;
    return { ...g, tasks: t.length ? { total: t.length, done, overdue: t.filter((x) => !(x.status === "done" || x.status === "cancelled") && x.due_date && x.due_date < today).length } : null }; })
    .sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] ?? 3) - ({ high: 0, medium: 1, low: 2 }[b.priority] ?? 3));
}

export default function ReviewsView({ programs, onOpenProgram, onStartProgram }) {
  const { orgId, user } = useAuth();
  const { products, stats, runs, reload } = useReviewData(orgId);
  const [cat, setCat] = useState("laundry_sheets");
  const [busy, setBusy] = useState({}); const [err, setErr] = useState(null); const [modal, setModal] = useState(null);
  const inCat = useMemo(() => (products || []).filter((p) => p.category === cat), [products, cat]);
  const counts = useMemo(() => Object.fromEntries(REVIEW_CATS.map(([k]) => [k, (products || []).filter((p) => p.category === k).length])), [products]);
  const opps = runs.find((r) => r.kind === "review_opps" && r.status === "done" && r.input?.category === cat);
  const oursReady = inCat.filter((p) => p.is_ours && p.insights);
  const compsReady = inCat.filter((p) => !p.is_ours && p.insights);
  // Category report: our range side by side, competitors, opportunities and range-level formula
  // recommendations (written first when missing or older than the newest read-out or scan; 1-3 minutes).
  // In a category we don't sell in yet, it's a new-category report: the competitor landscape,
  // shared gaps, our programs in flight and a concept formula.
  const [repErr, setRepErr] = useState(null);
  const categoryReport = (rewrite) => {
    setRepErr(null); const c = cat; const isNew = !oursReady.length;
    const r = openProductReport(async (status) => {
      status("Finding the programs tied to this category…");
      const progs = await categoryPrograms(c, inCat, programs || []);
      const { data: last } = await supabase.from("plm_agent_runs").select("result,finished_at,input").eq("org_id", orgId).eq("kind", "review_formula_category").eq("status", "done").order("created_at", { ascending: false }).limit(20);
      let rec = (last || []).find((x) => x.input?.category === c && (x.result?.scope === "concept") === isNew);
      const newest = [...(isNew ? compsReady : oursReady).map((p) => p.analyzed_at), opps?.finished_at].filter(Boolean).sort().pop();
      if (rewrite || !rec || (newest && rec.finished_at < newest)) {
        const label = REVIEW_CATS.find(([k]) => k === c)?.[1] || c;
        status(isNew ? `Writing a concept formula for a new ${label} product, aimed at the gaps competitors share. This takes 1 to 3 minutes; keep this tab open.` : `Writing formula recommendations across our ${label} range. This takes 1 to 3 minutes; keep this tab open.`);
        const fr = await callReviews({ action: "formula_category", category: c, program_ids: progs.map((g) => g.id) });
        if (!fr.success) throw new Error(fr.error || "The formula recommendations didn't finish.");
        rec = { result: fr.run?.result, finished_at: fr.run?.finished_at || new Date().toISOString() };
        reload();
      }
      status("Gathering reviews, surveys, competitors and opportunities…");
      const reviews = {};
      await Promise.all((isNew ? compsReady : oursReady).map(async (p) => { const { data } = await supabase.from("plm_reviews").select("rating,title,body,source,url,reviewed_at,moderation").eq("product_id", p.id).order("reviewed_at", { ascending: false, nullsFirst: false }).limit(600); reviews[p.id] = data || []; }));
      return buildCategoryReportHtml({ category: c, ours: oursReady.map((p) => ({ p, st: stats[p.id] })), competitors: inCat.filter((p) => !p.is_ours).map((p) => ({ p, st: stats[p.id] })),
        reviews, programs: progs, opps: opps ? { ...opps.result, finished_at: opps.finished_at } : null, recs: rec?.result || null, recsAt: rec?.finished_at });
    });
    if (r.error) setRepErr(r.error);
  };
  const run = async (key, body) => {
    setBusy((b) => ({ ...b, [key]: true })); setErr(null);
    const r = await callReviews(body);
    setBusy((b) => ({ ...b, [key]: false }));
    if (!r.success) setErr(r.error); reload(); return r;
  };
  const analyzed = inCat.filter((p) => p.insights).length;
  // A card added from an ASIN: Amazon's topics (when Helm is connected), then the web, then a read-out.
  const fillNew = async (card) => {
    setBusy((b) => ({ ...b, ["r" + card.id]: true }));
    if (card.asin) await callReviews({ action: "amazon_pull", product_id: card.id }); // not connected yet → fine, research still runs
    reload();
    const r = await callReviews({ action: "research", product_id: card.id });
    setBusy((b) => ({ ...b, ["r" + card.id]: false })); reload();
    if (!r.success) { setErr(r.error); return; }
    await run("a" + card.id, { action: "analyze", product_id: card.id });
  };
  useEffect(() => { if (products && !products.some((p) => p.category === cat)) { const first = REVIEW_CATS.find(([k]) => counts[k]); if (first) setCat(first[0]); } }, [products]); // eslint-disable-line

  if (!products) return <div className="rv"><style>{CSS}</style><div style={{ color: "var(--ink3)", fontSize: 13 }}>Loading reviews…</div></div>;
  return <div className="rv">
    <style>{CSS + PL_CSS + SV_CSS}</style>
    <div className="rv-bar">
      <div className="rv-cats">{REVIEW_CATS.map(([k, l]) => <button key={k} className={"rv-cat" + (cat === k ? " on" : "")} onClick={() => setCat(k)}>{l}{counts[k] ? <small>{counts[k]}</small> : null}</button>)}</div>
      <span style={{ flex: 1 }} />
      <button className="hw-btn" onClick={() => setModal({ kind: "add" })}><Icon name="plus" size={14} />Add product</button>
      <button className="hw-btn" disabled={busy.suggest} onClick={() => setModal({ kind: "suggest" })}><Icon name="spark" size={14} />Suggest competitors</button>
      <button className="hw-btn" onClick={() => setModal({ kind: "csv" })}><Icon name="download" size={14} style={{ transform: "rotate(180deg)" }} />Upload CSV</button>
      <button className="hw-btn" onClick={() => setModal({ kind: "amazon" })} title="Import Amazon review topics from a Helium 10 or Amazon Customer Feedback file"><Icon name="download" size={14} style={{ transform: "rotate(180deg)" }} />Import Amazon topics</button>
      <SurveyButton products={inCat.length ? inCat : products} run={run} onDone={reload} />
      <button className="hw-btn" disabled={!oursReady.length && !compsReady.length} title={oursReady.length ? "Our range, competitors, opportunities and formula recommendations for this category, to save as PDF and share. Shift-click to rewrite the formula recommendations." : compsReady.length ? "We don't sell here yet: the competitor landscape, shared gaps, our programs in this category and a concept formula, to save as PDF and share. Shift-click to rewrite the concept." : "Read the reviews on at least one product here first"} onClick={(e) => categoryReport(e.shiftKey)}><Icon name="spark" size={14} />Category report</button>
      <button className="hw-btn primary" disabled={busy.opps || analyzed < 2} title={analyzed < 2 ? "Analyse at least two products first" : ""} onClick={() => run("opps", { action: "opps", category: cat })}><Icon name="target" size={14} />{busy.opps ? "Scanning…" : "Find opportunities"}</button>
    </div>
    {err && <div className="rv-card" style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div>}
    {repErr && <div className="rv-card" style={{ color: "var(--coral)", fontSize: 13 }}>{repErr}</div>}
    <SupportStrip orgId={orgId} cat={cat} hasOurs={inCat.some((p) => p.is_ours)} onAddOurs={() => setModal({ kind: "add", ours: true })} onSynced={reload} />

    {!inCat.length ? <div className="rv-card" style={{ textAlign: "center", padding: "36px 20px" }}>
      <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>No {CAT_LABEL[cat].toLowerCase()} tracked yet</div>
      <p style={{ margin: "0 auto 14px", maxWidth: 520, fontSize: 13.5, color: "var(--ink2)" }}>Add our product and the competitors that matter. The copilot can suggest the leading products and find their listings for you.</p>
      <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}><button className="hw-btn primary" onClick={() => setModal({ kind: "suggest" })}><Icon name="spark" size={14} />Suggest products</button><button className="hw-btn" onClick={() => setModal({ kind: "add", ours: true })}>Add one of ours</button></div>
    </div> : <>
      <OppsPanel run={opps} busy={busy.opps} products={inCat} programs={programs} orgId={orgId} user={user} onStartProgram={onStartProgram} onOpenProgram={onOpenProgram} analyzed={analyzed} />
      <SurveyCompare products={inCat} onOpen={(p) => setModal({ kind: "product", id: p.id })} />
      <div className="rv-card" style={{ padding: 0, background: "transparent", border: "none" }}>
        <div className="rv-grid">{inCat.map((p) => <ProductCard key={p.id} p={p} st={stats[p.id]} busy={busy} onOpen={() => setModal({ kind: "product", id: p.id })}
          onResearch={() => run("r" + p.id, { action: "research", product_id: p.id }).then((r) => r.success && run("a" + p.id, { action: "analyze", product_id: p.id }))}
          onAnalyze={() => run("a" + p.id, { action: "analyze", product_id: p.id })} />)}</div>
      </div>
    </>}

    {modal?.kind === "add" && <ProductForm initial={{ category: cat, is_ours: !!modal.ours }} programs={programs} existing={products} onClose={() => setModal(null)} onSaved={(row) => { setModal(null); reload(); if (row?.id) fillNew(row); }} />}
    {modal?.kind === "amazon" && <AmazonImportModal products={products} cat={cat} onClose={() => setModal(null)} onDone={reload} run={run} />}
    {modal?.kind === "suggest" && <SuggestModal cat={cat} existing={inCat} onClose={() => setModal(null)} onAdded={() => { setModal(null); reload(); }} />}
    {modal?.kind === "csv" && <CsvModal products={inCat} cat={cat} onClose={() => setModal(null)} onDone={() => { reload(); }} />}
    {modal?.kind === "product" && <ProductModal p={(products || []).find((x) => x.id === modal.id)} st={stats[modal.id]} programs={programs} busy={busy} run={run} onClose={() => setModal(null)} onChanged={reload} onOpenProgram={onOpenProgram} />}
  </div>;
}

// Support tickets from Gorgias: sync status, and how much product feedback in this
// category is landing on a card.
function SupportStrip({ orgId, cat, hasOurs, onAddOurs, onSynced }) {
  const [hook, setHook] = useState(false);
  const [state, setState] = useState(undefined); const [sum, setSum] = useState([]); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null); const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!orgId) return; let alive = true;
    Promise.all([
      supabase.from("plm_sync_state").select("last_result,last_run_at,locked_until").eq("org_id", orgId).eq("source", "gorgias").maybeSingle(),
      supabase.from("plm_support_summary").select("category,feedback_n,on_card_n,negative_n").eq("org_id", orgId).eq("source", "gorgias"),
    ]).then(([a, b]) => { if (!alive) return; setState(a.error ? null : a.data || null); setSum(b.data || []); });
    return () => { alive = false; };
  }, [orgId, tick]);
  if (state === undefined) return null;
  const sync = async () => {
    setBusy(true); setMsg(null);
    const out = await callReviews({ action: "support_sync" });
    setBusy(false); setMsg(out.success ? (out.running ? "A sync is already running." : null) : out.error); setTick((t) => t + 1); onSynced?.();
  };
  if (!state) return <div className="rv-sup muted"><Icon name="inbox" size={14} /><span><b>Support tickets</b> · Not synced yet. Once Gorgias is connected, product feedback from tickets lands on our cards here.{msg && <span style={{ color: "var(--coral)" }}> {msg}</span>}</span><button className="hw-btn" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Sync now"}</button></div>;
  const r = state.last_result || {}; const here = sum.find((x) => x.category === cat);
  const total = sum.reduce((a, x) => a + x.feedback_n, 0);
  return <div className="rv-sup">
    <Icon name="inbox" size={14} />
    <div style={{ flex: 1, minWidth: 0 }}>
      <div><b>Support tickets</b> · {state.last_run_at ? `synced ${ago(state.last_run_at)}` : "first sync pending"}
        {r.tickets != null && <> · {Number(r.tickets).toLocaleString()} read, {Number(r.feedback || 0).toLocaleString()} about products</>}
        {r.history_from && <> · from {new Date(r.history_from).toLocaleDateString(undefined, { month: "short", year: "numeric" })}{r.backfill_done ? "" : " (still loading history)"}</>}
        {r.pending ? <> · {Number(r.pending).toLocaleString()} waiting to be read</> : null}</div>
      {here ? <div style={{ color: "var(--ink2)" }}>{here.feedback_n.toLocaleString()} about {CAT_LABEL[cat].toLowerCase()}{here.negative_n ? ` (${here.negative_n.toLocaleString()} negative)` : ""}
        {here.on_card_n ? `, ${here.on_card_n.toLocaleString()} on our card${here.on_card_n < here.feedback_n ? "s" : ""}` : ""}
        {!hasOurs && <>{" "}— <button className="rv-link" onClick={onAddOurs}>add our product</button> to see them on a card.</>}</div>
        : total ? <div style={{ color: "var(--ink3)" }}>None about {CAT_LABEL[cat].toLowerCase()} yet.</div> : null}
      {(msg || r.error) && <div style={{ color: "var(--coral)" }}>{msg || r.error}</div>}
      {!msg && !r.error && !!r.rate_limited && <div style={{ color: "var(--ink3)" }}>Gorgias was busy, so this run read less. The next run carries on.</div>}
    </div>
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      <button className="hw-btn" onClick={() => setHook(true)}>Live tickets setup</button>
      <button className="hw-btn" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Sync now"}</button>
    </div>
    {hook && <HookSetup onClose={() => setHook(false)} />}
  </div>;
}

// Steps for Gorgias's HTTP integration, with the values to copy.
function HookSetup({ onClose }) {
  const [info, setInfo] = useState(null); const [copied, setCopied] = useState(null);
  useEffect(() => { getSupportHookInfo().then(setInfo); }, []);
  const copy = async (k, v) => { try { await navigator.clipboard.writeText(v); setCopied(k); setTimeout(() => setCopied(null), 1500); } catch { setCopied("fail"); } };
  const Val = ({ k, label, v, mono = true }) => <div style={{ marginTop: 6 }}>
    <div style={{ fontSize: 11.5, color: "var(--ink3)", marginBottom: 3 }}>{label}</div>
    <div style={{ display: "flex", gap: 6, alignItems: "flex-start" }}>
      <code style={{ flex: 1, minWidth: 0, fontFamily: mono ? "ui-monospace,monospace" : "inherit", fontSize: 12, background: "var(--surface2,#f4f5f7)", border: "1px solid var(--line)", borderRadius: 6, padding: "6px 8px", wordBreak: "break-all", whiteSpace: "pre-wrap", userSelect: "all" }}>{v}</code>
      <button className="hw-btn" onClick={() => copy(k, v)}>{copied === k ? "Copied" : "Copy"}</button>
    </div></div>;
  const step = (n, title, body) => <div style={{ display: "flex", gap: 10, padding: "10px 0", borderTop: n > 1 ? "1px solid var(--line)" : "none" }}>
    <div style={{ flex: "none", width: 22, height: 22, borderRadius: 11, background: "var(--accent-soft,#e8f0fe)", color: "var(--accent-ink)", fontSize: 12, fontWeight: 700, display: "grid", placeItems: "center" }}>{n}</div>
    <div style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.5 }}><b>{title}</b>{body}</div></div>;
  return <Modal title="Send new Gorgias tickets to Helm" onClose={onClose} width={640} footer={<button className="hw-btn primary" onClick={onClose}>Done</button>}>
    {!info ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>Loading…</div> : !info.success ? <div style={{ fontSize: 13, color: "var(--coral)" }}>{info.error}</div> : <div>
      <p style={{ margin: "0 0 6px", fontSize: 13, color: "var(--ink2)" }}>Gorgias will post each new message to Helm as it arrives. This uses none of your Gorgias API allowance. Helm keeps only customers' messages (redacted) and sorts them on the half-hourly run. Needs a Gorgias admin.</p>
      {step(1, "Open HTTP integrations", <div>In Gorgias: <b>Settings → HTTP integration</b> (under Account) → <b>Add HTTP integration</b>.</div>)}
      {step(2, "Name and URL", <><div>Name it <i>Helm – product feedback</i>, then paste the URL.</div><Val k="url" label="URL" v={info.url} /></>)}
      {step(3, "Method and content", <div>HTTP method <b>POST</b>, request content type <b>application/json</b>.</div>)}
      {step(4, "Header", <><div>Add one header. Treat the value like a password: it's what lets Gorgias in.</div><Val k="hn" label="Header name" v={info.header_name} /><Val k="hv" label="Header value" v={info.header_value} /></>)}
      {step(5, "Request body", <><div>Paste exactly this. Customer names and emails are left out on purpose.</div><Val k="body" label="Body" v={info.body} /></>)}
      {step(6, "Trigger", <div>Tick only <b>{info.trigger}</b>, then <b>Add integration</b>.</div>)}
      {step(7, "Check it", <div>Once a customer writes in, the integration's <b>Events</b> tab in Gorgias should show successful (200) calls, and this strip's ticket count goes up after the next run.</div>)}
      {copied === "fail" && <div style={{ fontSize: 12, color: "var(--coral)" }}>Copy isn't allowed here; select the text and copy it instead.</div>}
    </div>}
  </Modal>;
}

function ProductCard({ p, st, busy, onOpen, onResearch, onAnalyze, onUnlink, roleChip }) {
  const ins = p.insights; const working = busy["r" + p.id] || busy["a" + p.id];
  if (working && !ins && /^Amazon [A-Z0-9]{10}$/.test(p.name)) return <div className={"rv-p" + (p.is_ours ? " ours" : "")}><div className="brand">Amazon · {p.asin}</div><h4>Finding this product…</h4><div style={{ fontSize: 12.8, color: "var(--ink3)" }}>Looking up the listing, collecting reviews and reading them. About two minutes.</div></div>;
  const topNeg = (ins?.complaints || [])[0], topPos = (ins?.praise || [])[0];
  return <div className={"rv-p" + (p.is_ours ? " ours" : "")} role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()}>
    <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
      <div style={{ flex: 1, minWidth: 0 }}>{roleChip ? <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 3 }}><RoleChip ours={p.is_ours} /><span className="brand">{p.brand || ""}</span></div> : <div className="brand">{p.brand || "—"}{p.is_ours && <span style={{ marginLeft: 6, color: "var(--accent-ink)" }}>· Ours</span>}</div>}<h4>{p.name}</h4></div>
      {p.published_rating != null && <div style={{ textAlign: "right" }}><div style={{ fontWeight: 750, fontSize: 16 }}>{stars(p.published_rating)}</div><div style={{ fontSize: 11, color: "var(--ink3)" }}>{Number(p.published_count || 0).toLocaleString()} on retailers</div></div>}
    </div>
    <div className="rv-meta">{(() => { const cx = st?.cx_n || 0; const rv = (st?.n || 0) - cx; const rated = st?.rated_n ?? st?.n ?? 0;
      return <>{rv || !cx ? <span>{rv ? `${rv.toLocaleString()} reviews in Helm` : "No reviews in Helm yet"}</span> : null}{cx ? <span>{cx.toLocaleString()} support tickets</span> : null}{rated ? <span>{Math.round((st.low_n / rated) * 100)}% 1–2★{st.unpub_n ? ` published · ${Math.round(((st.all_low_n || 0) / (st.all_rated_n || 1)) * 100)}% with ${st.unpub_n.toLocaleString()} not published` : ""}</span> : null}</>; })()}{p.analyzed_at && <span>Read {ago(p.analyzed_at)}</span>}{p.amazon_insights && <span title={`Amazon's topics from about ${azReviews(p.amazon_insights) || "?"} Amazon reviews, ${fmtDate(p.amazon_insights.from)}–${fmtDate(p.amazon_insights.to)}`}>Amazon topics · {approx(azReviews(p.amazon_insights))} reviews</span>}<SurveyChip p={p} /></div>
    {ins?.summary && <div style={{ fontSize: 12.8, color: "var(--ink2)", lineHeight: 1.45, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{ins.summary}</div>}
    {(topNeg || topPos) && <div className="rv-chips">{topNeg && <Chip t="coral">{topNeg.theme}</Chip>}{topPos && <Chip t="green">{topPos.theme}</Chip>}</div>}
    <div style={{ display: "flex", gap: 6, marginTop: "auto" }} onClick={(e) => e.stopPropagation()}>
      {(!st?.n || !p.researched_at) && !(p.surveys || []).length ? <button className="hw-btn sm" disabled={working} onClick={onResearch}><Icon name="globe" size={13} />{working ? "Working…" : "Research & read"}</button>
        : <button className="hw-btn sm" disabled={working} onClick={onAnalyze}><Icon name="spark" size={13} />{working ? "Reading…" : p.insights ? "Read again" : "Read reviews"}</button>}
      {onUnlink && <><span style={{ flex: 1 }} /><button className="hw-btn ghost sm" title="Unlink from this program (the card and its reviews stay)" onClick={onUnlink}><Icon name="x" size={13} />Unlink</button></>}
    </div>
  </div>;
}

function OppsPanel({ run, busy, products, programs, orgId, user, onStartProgram, onOpenProgram, analyzed }) {
  const [sendTo, setSendTo] = useState({}); const [sent, setSent] = useState({});
  const R = run?.result; const byId = Object.fromEntries(products.map((p) => [p.id, p]));
  const send = async (o, i) => {
    const pid = sendTo[i]; if (!pid) return;
    const { error } = await supabase.from("plm_agent_runs").insert({ org_id: orgId, program_id: pid, kind: "review_insight", title: o.title, status: "done", input: { source: "reviews" }, result: { title: o.title, type: o.type, insight: o.insight, brief: o.brief, evidence: o.evidence || [] }, created_by: user?.id || null, finished_at: new Date().toISOString() });
    setSent((s) => ({ ...s, [i]: error ? "Couldn't send: " + error.message : "Sent to the program's Copilot" }));
  };
  if (!R) return <div className="rv-card"><div className="rv-h">Opportunities</div><div style={{ fontSize: 13, color: "var(--ink3)" }}>{busy ? "Comparing every product's read-out… about a minute." : analyzed < 2 ? `Read the reviews of at least two products here (${analyzed} done), then find opportunities.` : "Ready. Find opportunities compares every product's read-out and proposes new products and iterations."}</div></div>;
  const cols = (R.products || []).filter((p) => byId[p.id] || true);
  return <>
    <div className="rv-card">
      <div className="rv-h"><Icon name="target" size={16} style={{ color: "var(--accent)" }} />Opportunities<span className="sp" /><span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>From {cols.length} read-outs · {ago(run.finished_at)}{busy ? " · rescanning…" : ""}</span></div>
      {R.summary && <p style={{ margin: "0 0 12px", fontSize: 13.5, color: "var(--ink2)", lineHeight: 1.5 }}>{R.summary}</p>}
      <div className="rv-opps">{(R.opportunities || []).map((o, i) => <div key={i} className="rv-opp">
        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}><Chip t={(OPP_TYPE[o.type] || ["", "slate"])[1]}>{(OPP_TYPE[o.type] || [o.type])[0]}</Chip>{o.size && <Chip t={o.size === "high" ? "coral" : o.size === "medium" ? "amber" : "slate"}>{o.size} impact</Chip>}</div>
        <h4>{o.title}</h4><p>{o.insight}</p>
        {(o.evidence || []).slice(0, 2).map((e, k) => <div key={k} className="rv-q">{e.quote ? `"${e.quote}"` : ""} <span style={{ fontStyle: "normal", color: "var(--ink3)" }}>— {e.product}</span></div>)}
        {o.brief && <details><summary style={{ fontSize: 12.5, fontWeight: 650, cursor: "pointer" }}>Brief</summary><p style={{ marginTop: 6 }}>{o.brief}</p></details>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4, alignItems: "center" }}>
          <button className="hw-btn primary sm" onClick={() => onStartProgram(`${o.title}. ${o.brief || o.insight}`)}><Icon name="spark" size={13} />Start a program</button>
          <select className="hw-input" style={{ height: 30, fontSize: 12, width: "auto", maxWidth: 180 }} value={sendTo[i] || ""} onChange={(e) => setSendTo((s) => ({ ...s, [i]: e.target.value }))} aria-label="Send to program"><option value="">Send to a program…</option>{(programs || []).filter((p) => p.current_stage !== "launched").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {sendTo[i] && <button className="hw-btn sm" onClick={() => send(o, i)}>Send</button>}
          {sent[i] && <span style={{ fontSize: 12, color: /Couldn't/.test(sent[i]) ? "var(--coral)" : "var(--green)" }}>{sent[i]}</span>}
        </div>
      </div>)}</div>
    </div>
    {(R.matrix || []).length > 0 && <div className="rv-card">
      <div className="rv-h">Who wins on what<span className="sp" /><span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>1–5, from review language</span></div>
      <div className="rv-mx"><table>
        <thead><tr><th>Attribute</th>{cols.map((p) => <th key={p.id} style={p.is_ours ? { color: "var(--accent-ink)" } : null}>{p.brand ? `${p.brand} ` : ""}{p.name}{p.is_ours ? " (ours)" : ""}</th>)}<th style={{ textAlign: "left" }}>Note</th></tr></thead>
        <tbody>{R.matrix.map((m) => <tr key={m.attribute}><td style={{ fontWeight: 600 }}>{ATTR_LABEL[m.attribute] || m.attribute}</td>
          {cols.map((p) => { const v = m.scores?.[p.id]; return <td key={p.id}>{v == null ? <span style={{ color: "var(--ink4,#9aa)" }}>–</span> : <span className="rv-sc" style={{ background: scoreCol(v) }}>{Number(v).toFixed(1)}</span>}</td>; })}
          <td style={{ textAlign: "left", whiteSpace: "normal", minWidth: 220, color: "var(--ink2)" }}>{m.note}</td></tr>)}</tbody>
      </table></div>
    </div>}
  </>;
}

function ProductForm({ initial, programs, existing, onClose, onSaved }) {
  const { orgId, user } = useAuth();
  const [f, setF] = useState(() => { const x = { is_ours: false, category: "laundry_sheets", urls: (initial?.listings || []).map((l) => l.url).join("\n"), ...initial }; for (const k of ["name", "brand", "asin", "bv_product_id", "price_note", "program_id"]) x[k] = x[k] ?? ""; x.excl = (initial?.exclude_terms || []).join("\n"); return x; });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null); const [more, setMore] = useState(false);
  const editing = !!initial?.id;
  const asin = parseAsin(f.asin); const asinBad = !!String(f.asin || "").trim() && !asin;
  const dupe = !editing && asin ? (existing || []).find((p) => p.asin === asin) : null;
  const canSave = !busy && !asinBad && !dupe && (f.name.trim() || asin);
  const save = async () => {
    setBusy(true); setErr(null);
    const urls = String(f.urls || "").split(/\s+/).map((u) => u.trim()).filter((u) => /^https?:\/\//.test(u));
    const prev = initial?.listings || [];
    const listings = urls.map((u) => prev.find((l) => l.url === u) || { retailer: host(u), url: u });
    if (asin && !listings.some((l) => /amazon\./.test(l.url))) listings.unshift({ retailer: "Amazon", url: amazonUrl(asin) });
    const row = { name: f.name.trim() || `Amazon ${asin}`, brand: f.brand.trim() || null, is_ours: !!f.is_ours, category: f.category, asin: asin || null, bv_product_id: f.bv_product_id.trim() || null, program_id: f.program_id || null, price_note: f.price_note || null, listings, exclude_terms: String(f.excl || "").split(/\n|,/).map((x) => x.trim()).filter(Boolean), updated_at: new Date().toISOString() };
    const q = editing ? supabase.from("plm_review_products").update(row).eq("id", initial.id) : supabase.from("plm_review_products").insert({ ...row, org_id: orgId, created_by: user?.id || null }).select().single();
    const { data, error } = await q; setBusy(false);
    if (error) setErr(error.message); else onSaved(editing ? null : data);
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const asinNote = asinBad ? <span style={{ color: "var(--coral)" }}>That isn't an ASIN or an Amazon product link.</span> : dupe ? <span style={{ color: "var(--coral)" }}>Already tracked as {dupe.brand ? dupe.brand + " " : ""}{dupe.name}.</span> : asin ? <span style={{ color: "var(--green)" }}>ASIN {asin}</span> : null;
  const details = <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 }}>
    <label className="hw-field"><span>Product name{!editing && asin ? " (optional)" : ""}</span><input className="hw-input" value={f.name} onChange={set("name")} placeholder={asin ? "Found from Amazon if left blank" : "e.g. Platinum Plus ActionPacs"} /></label>
    <label className="hw-field"><span>Brand</span><input className="hw-input" value={f.brand} onChange={set("brand")} placeholder={asin ? "Found from Amazon if left blank" : "e.g. Cascade"} /></label>
    {editing && <label className="hw-field"><span>Category</span><select className="hw-input" value={f.category} onChange={set("category")}>{REVIEW_CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
    <label className="hw-field"><span>Linked program</span><select className="hw-input" value={f.program_id} onChange={set("program_id")}><option value="">None</option>{(programs || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {editing && <label className="hw-field"><span>Amazon ASIN or link</span><input className="hw-input" value={f.asin} onChange={set("asin")} placeholder="B0… or an amazon.com link" />{asinNote && <small style={{ fontSize: 12 }}>{asinNote}</small>}</label>}
    <label className="hw-field"><span>Bazaarvoice product ID (ours)</span><input className="hw-input" value={f.bv_product_id} onChange={set("bv_product_id")} /></label>
    <label className="hw-field" style={{ gridColumn: "1/-1" }}><span>Other listing pages (one URL per line: Walmart, Target, brand site)</span><textarea className="hw-input" rows={3} value={f.urls} onChange={set("urls")} style={{ height: "auto", padding: 8 }} /></label>
    <label className="hw-field" style={{ gridColumn: "1/-1" }}><span>Leave out (one per line): other products or sites whose reviews shouldn't count here, e.g. an older product with a similar name</span><textarea className="hw-input" rows={2} value={f.excl} onChange={set("excl")} placeholder="Power Pebbles" style={{ height: "auto", padding: 8 }} /></label>
    {editing && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}><input type="checkbox" checked={!!f.is_ours} onChange={set("is_ours")} />This is an Earth Breeze product</label>}
    {err && <div style={{ color: "var(--coral)", fontSize: 12.5, gridColumn: "1/-1" }}>{err}</div>}
  </div>;
  if (editing) return <div>{details}<div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><button className="hw-btn primary" disabled={!canSave} onClick={save}>Save changes</button></div></div>;
  return <Modal title="Add a product to track" onClose={onClose} width={680} footer={<button className="hw-btn primary" disabled={!canSave} onClick={save}>{busy ? "Adding…" : asin && !f.name.trim() ? "Add and pull reviews" : "Add product"}</button>}>
    <div className="az-add">
      <label className="hw-field"><span>Amazon link or ASIN</span><input className="hw-input az-big" autoFocus value={f.asin} onChange={set("asin")} placeholder="Paste an amazon.com product link, or an ASIN like B0FFVP3QQZ" /></label>
      <div className="az-hint">{asinNote || "That's all Helm needs. It finds the product's name, ratings and reviews, adds Amazon's review topics, and reads them. No Amazon listing? Fill in the name below instead."}</div>
      <div className="az-who"><Seg value={f.is_ours ? "ours" : "comp"} options={[["comp", "Competitor"], ["ours", "Earth Breeze"]]} onChange={(v) => setF({ ...f, is_ours: v === "ours" })} />
        <select className="hw-input" style={{ width: "auto" }} value={f.category} onChange={set("category")} aria-label="Category">{REVIEW_CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      {!more ? <button className="rv-link" style={{ alignSelf: "flex-start", fontSize: 13 }} onClick={() => setMore(true)}>{asin ? "Add details (optional)" : "No Amazon listing? Add by name"}</button> : details}
      {!more && err && <div style={{ color: "var(--coral)", fontSize: 12.5 }}>{err}</div>}
    </div>
  </Modal>;
}

function SuggestModal({ cat, existing, onClose, onAdded }) {
  const { orgId, user } = useAuth();
  const [res, setRes] = useState(null); const [err, setErr] = useState(null); const [sel, setSel] = useState(new Set()); const [busy, setBusy] = useState(false); const [, setT] = useState(0);
  useEffect(() => { let alive = true; (async () => { const r = await callReviews({ action: "suggest", category: cat, exclude: existing.map((p) => `${p.brand || ""} ${p.name}`.trim()) }); if (!alive) return; if (!r.success) setErr(r.error); else { const list = r.run?.result?.products || []; setRes(list); setSel(new Set(list.map((_, i) => i))); } })(); return () => { alive = false; }; }, []); // eslint-disable-line
  useEffect(() => { if (res || err) return; const t = setInterval(() => setT((x) => x + 1), 1000); return () => clearInterval(t); }, [res, err]);
  const add = async () => {
    setBusy(true);
    const rows = res.filter((_, i) => sel.has(i)).map((p) => ({ org_id: orgId, created_by: user?.id || null, name: p.name, brand: p.brand || null, category: cat, is_ours: /earth ?breeze/i.test(p.brand || ""), listings: [{ retailer: p.retailer || host(p.url), url: p.url, rating: p.rating ?? null, review_count: p.review_count ?? null, price: p.price || null }], published_rating: p.rating ?? null, published_count: p.review_count ?? null, price_note: p.price || null }));
    const { error } = await supabase.from("plm_review_products").insert(rows); setBusy(false);
    if (error) setErr(error.message); else onAdded();
  };
  return <Modal title={`Suggest ${CAT_LABEL[cat].toLowerCase()} to track`} onClose={onClose} width={720} footer={res && <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>{sel.size} selected</span><button className="hw-btn primary" disabled={busy || !sel.size} onClick={add}>Add {sel.size} products</button></>}>
    {err ? <div style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div> : !res ? <div style={{ fontSize: 13, color: "var(--ink3)", padding: "20px 0" }}>Searching retailers for the leading and challenger products… this takes a minute or two.<div className="cp-bar" style={{ marginTop: 12, height: 5, borderRadius: 3, background: "var(--sunken)", overflow: "hidden" }}><i style={{ display: "block", height: "100%", width: "40%", background: "var(--accent)", animation: "cpslide 1.6s ease-in-out infinite" }} /></div><style>{"@keyframes cpslide{0%{transform:translateX(-100%)}100%{transform:translateX(260%)}}"}</style></div>
      : !res.length ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>Nothing verified came back. Try again or add products by hand.</div>
      : <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>{res.map((p, i) => <label key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start", border: "1px solid var(--line)", borderRadius: 10, padding: 10, cursor: "pointer" }}>
        <input type="checkbox" checked={sel.has(i)} onChange={() => setSel((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; })} style={{ width: 18, height: 18, marginTop: 2 }} />
        <span style={{ flex: 1, minWidth: 0 }}><b>{p.brand} {p.name}</b><div style={{ fontSize: 12, color: "var(--ink3)" }}>{[p.rating != null ? stars(p.rating) : null, p.review_count ? `${Number(p.review_count).toLocaleString()} reviews` : null, p.price].filter(Boolean).join(" · ")} · <a href={p.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: "var(--accent-ink)" }}>{host(p.url)}</a></div>{p.why && <div style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 3 }}>{p.why}</div>}</span>
      </label>)}</div>}
  </Modal>;
}

// ───────── CSV import ─────────
function parseCsv(text) {
  const rows = []; let row = []; let f = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === "," || c === "\t") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some((x) => x !== "")) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}
const GUESS = { status: /moderation status|^status$/i, rating: /^(rating|stars?|overall|score|review rating)$/i, title: /title|headline|summary/i, body: /^(review|review text|text|body|content|comment|review body|reviewtext)$/i, date: /date|submitted|submission|created|time/i, product: /product ?(id|name)?|asin|sku|item/i, id: /^(review ?id|id)$/i };
// Bazaarvoice API JSON (an array of reviews, or a response with Results): the
// columns the import maps, plus extra fields kept per review. No reviewer details.
function bvMeta(x) {
  const sec = x.SecondaryRatings || {}; const inc = x.ContextDataValues?.IncentivizedReview?.Value ?? (x.Badges?.incentivizedReview ? "True" : null);
  const m = { quality: sec.Quality?.Value ?? null, value: sec.Value?.Value ?? null, recommended: typeof x.IsRecommended === "boolean" ? x.IsRecommended : null,
    incentivized: inc == null ? null : String(inc).toLowerCase() === "true", solicited: x.CampaignId ? /^BV_PIE|SAMPL/i.test(x.CampaignId) : null, campaign: x.CampaignId || null, syndicated: x.IsSyndicated === true ? true : null };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v != null));
}
function parseBvJson(text) {
  let j; try { j = JSON.parse(text); } catch { return null; }
  const list = Array.isArray(j) ? j : Array.isArray(j?.Results) ? j.Results : null;
  if (!list?.length || !list.some((x) => x && (x.ReviewText != null || x.Rating != null))) return null;
  const rows = [["Id", "ProductId", "Product name", "Rating", "Title", "ReviewText", "SubmissionTime"]];
  for (const x of list) { const r = [x.Id, x.ProductId, x.OriginalProductName || "", x.Rating, x.Title || "", x.ReviewText || "", x.SubmissionTime || ""]; r.meta = bvMeta(x); r.verified = x.Badges?.verifiedPurchaser ? true : null; r.altName = x.OriginalProductName; rows.push(r); }
  return rows;
}

// Moderation status from an export: approved stays published; rejected and pending are kept as unpublished feedback.
const modOf = (v) => { const s = String(v || "").trim().toLowerCase(); return /reject/.test(s) ? "rejected" : /pend|submitted|queue/.test(s) ? "pending" : null; };
function CsvModal({ products, cat, fixedProduct, onClose, onDone }) {
  const { orgId } = useAuth();
  const [rows, setRows] = useState(null); const [map, setMap] = useState({}); const [source, setSource] = useState("bazaarvoice"); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(null); const [err, setErr] = useState(null); const [paste, setPaste] = useState(""); const [isBv, setIsBv] = useState(false); const [linked, setLinked] = useState({});
  const load = async (file) => loadText(await file.text());
  const loadText = (text) => {
    setErr(null); setMsg(null);
    const bv = parseBvJson(text);
    if (bv) { setIsBv(true); setRows(bv); setMap({ id: 0, product: 1, rating: 3, title: 4, body: 5, date: 6 }); setSource("bazaarvoice"); return; }
    if (/^\s*[\[{]/.test(text)) { setErr("That JSON isn't a list of Bazaarvoice reviews. For other sources, use a CSV."); return; }
    setIsBv(false);
    const r = parseCsv(text);
    if (r.length < 2) { setErr("That file has no rows."); return; }
    const head = r[0]; const m = {};
    for (const [k, re] of Object.entries(GUESS)) { const i = head.findIndex((h) => re.test(String(h).trim())); if (i >= 0 && !Object.values(m).includes(i)) m[k] = i; }
    if (m.body == null) { const i = head.findIndex((h) => /review|text|comment/i.test(h) && !Object.values(m).includes(head.indexOf(h))); if (i >= 0) m.body = i; }
    setRows(r); setMap(m);
    if (/amazon|asin/i.test(head.join(" "))) setSource("amazon");
  };
  const head = rows?.[0] || []; const data = rows ? rows.slice(1) : [];
  const match = (v) => { const s = String(v || "").trim().toLowerCase(); if (!s) return null; return products.find((p) => [p.bv_product_id, p.asin, p.name, `${p.brand || ""} ${p.name}`].filter(Boolean).some((x) => String(x).trim().toLowerCase() === s)) || null; };
  const target = (r) => fixedProduct || (isBv && linked[String(r[1])] ? products.find((p) => p.id === linked[String(r[1])]) : null) || (map.product != null ? match(r[map.product]) : null) || (r.altName ? match(r.altName) : null);
  // Link a Bazaarvoice product ID to a card: saved on the card, so later uploads and syncs match too.
  const link = async (bvId, cardId) => {
    if (!cardId) return; setErr(null);
    const { error } = await supabase.from("plm_review_products").update({ bv_product_id: bvId, updated_at: new Date().toISOString() }).eq("id", cardId);
    if (error) { setErr(error.message); return; }
    setLinked((l) => ({ ...l, [bvId]: cardId }));
  };
  const missingIds = isBv && !fixedProduct ? [...new Map(data.filter((r) => !target(r) && r[1]).map((r) => [String(r[1]), r[2]])).entries()] : [];
  const ready = data.filter((r) => map.body != null && (r[map.body] || "").trim() && target(r));
  const unmatched = fixedProduct ? 0 : data.length - ready.length;
  const toDate = (v) => { const d = new Date(v); return isNaN(d) ? null : d.toISOString().slice(0, 10); };
  const go = async () => {
    setBusy(true); setErr(null);
    const recs = ready.map((r) => { const p = target(r); const body = String(r[map.body]).trim(); const date = map.date != null ? toDate(r[map.date]) : null;
      return { org_id: orgId, product_id: p.id, source, meta: r.meta || null, moderation: map.status != null ? modOf(r[map.status]) : null, external_id: map.id != null && r[map.id] ? String(r[map.id]).trim() : "csv-" + hashStr(body + "|" + (date || "") + "|" + (map.rating != null ? r[map.rating] : "")), rating: map.rating != null ? (parseFloat(r[map.rating]) || null) : null, title: map.title != null ? String(r[map.title] || "").slice(0, 300) || null : null, body: body.slice(0, 5000), reviewed_at: date, url: null, verified: r.verified ?? null }; });
    let saved = 0;
    for (let i = 0; i < recs.length; i += 500) {
      const { data: d, error } = await supabase.from("plm_reviews").upsert(recs.slice(i, i + 500), { onConflict: "product_id,source,external_id", ignoreDuplicates: true }).select("id");
      if (error) { setErr(error.message); break; } saved += (d || []).length;
    }
    setBusy(false); setMsg(`${saved.toLocaleString()} new reviews imported${recs.length - saved ? `, ${(recs.length - saved).toLocaleString()} already in Helm` : ""}.`); onDone();
  };
  const sel = (k, label) => <label className="hw-field"><span>{label}</span><select className="hw-input" value={map[k] ?? ""} onChange={(e) => setMap({ ...map, [k]: e.target.value === "" ? undefined : +e.target.value })}><option value="">—</option>{head.map((h, i) => <option key={i} value={i}>{h}</option>)}</select></label>;
  return <Modal title={fixedProduct ? `Upload reviews for ${fixedProduct.name}` : `Upload reviews · ${CAT_LABEL[cat]}`} onClose={onClose} width={720} footer={rows && !msg ? <><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>{ready.length.toLocaleString()} ready{unmatched ? ` · ${unmatched.toLocaleString()} rows don't match a product card` : ""}</span><button className="hw-btn primary" disabled={busy || !ready.length} onClick={go}>{busy ? "Importing…" : `Import ${ready.length.toLocaleString()} reviews`}</button></> : msg ? <button className="hw-btn primary" onClick={onClose}>Done</button> : null}>
    {!rows ? <div>
      <p style={{ margin: "0 0 10px", fontSize: 13, color: "var(--ink2)" }}>Any review export works: Bazaarvoice, Amazon, Walmart or Target, or a survey. Columns are matched automatically and you can change them. {fixedProduct ? "Every row goes to this product." : "Rows are matched to product cards by the product ID, ASIN or name column."}</p>
      <input type="file" accept=".csv,.tsv,.json,text/csv,application/json" onChange={(e) => e.target.files[0] && load(e.target.files[0])} />
      <div style={{ fontSize: 12.5, color: "var(--ink3)", margin: "12px 0 6px" }}>Or paste CSV or Bazaarvoice JSON:</div>
      <textarea className="hw-input rv-paste" value={paste} onChange={(e) => setPaste(e.target.value)} rows={5} placeholder='[{"Id": "…", "ProductId": "…", "Rating": 5, "ReviewText": "…"}]' style={{ width: "100%", fontFamily: "ui-monospace,monospace", fontSize: 12 }} />
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}><button className="hw-btn" disabled={!paste.trim()} onClick={() => loadText(paste)}>Use pasted text</button></div>
      {err && <div style={{ color: "var(--coral)", fontSize: 12.5, marginTop: 8 }}>{err}</div>}
    </div> : msg ? <div style={{ fontSize: 14, color: "var(--green)" }}>{msg} Read the reviews on each card to update its read-out.</div> : <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 8 }}>
        {sel("body", "Review text")}{sel("rating", "Rating")}{sel("status", "Moderation status")}{sel("title", "Title")}{sel("date", "Date")}{sel("id", "Review ID")}{!fixedProduct && sel("product", "Product (ID, ASIN or name)")}
        <label className="hw-field"><span>Source</span><select className="hw-input" value={source} onChange={(e) => setSource(e.target.value)}>{["bazaarvoice", "amazon", "walmart", "target", "survey", "cx", "csv"].map((s) => <option key={s}>{s}</option>)}</select></label>
      </div>
      <div style={{ fontSize: 12, color: "var(--ink3)" }}>{data.length.toLocaleString()} rows in the file. First rows:</div>
      <div style={{ maxHeight: 200, overflow: "auto", border: "1px solid var(--line)", borderRadius: 8, fontSize: 12 }}>{data.slice(0, 5).map((r, i) => <div key={i} style={{ padding: "6px 8px", borderTop: i ? "1px solid var(--line)" : "none" }}><b>{map.rating != null ? `${r[map.rating]}★ ` : ""}{map.title != null ? r[map.title] : ""}</b> {map.body != null ? String(r[map.body]).slice(0, 180) : <i>Pick the review text column</i>}{!fixedProduct && <span style={{ color: target(r) ? "var(--green)" : "var(--coral)" }}> · {target(r)?.name || "no matching card"}</span>}</div>)}</div>
      {missingIds.length > 0 && <div style={{ fontSize: 12.5, color: "var(--ink2)", background: "var(--surface2,#f6f7f9)", borderRadius: 8, padding: "8px 10px" }}>
        No card has {missingIds.length === 1 ? "this Bazaarvoice product ID" : "these Bazaarvoice product IDs"} yet. Link {missingIds.length === 1 ? "it" : "each"} to a card (the ID is saved on the card) or add the product first:
        {missingIds.slice(0, 8).map(([id, name]) => <div key={id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
          <span style={{ fontFamily: "ui-monospace,monospace", fontSize: 12, flex: "1 1 220px", minWidth: 0 }}>{id}{name ? ` · ${name}` : ""}</span>
          <select className="hw-input" style={{ width: "auto", height: 30, maxWidth: "100%" }} value="" onChange={(e) => link(id, e.target.value)} aria-label={`Card for ${id}`}><option value="">Link to card…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.brand ? p.brand + " " : ""}{p.name}{p.bv_product_id ? ` (has ${p.bv_product_id})` : ""}</option>)}</select>
        </div>)}</div>}
      {isBv && <div style={{ fontSize: 12, color: "var(--ink3)" }}>Bazaarvoice JSON: quality and value scores, recommend, incentivised and how the review was collected are kept. Reviewer names, locations, age and gender are not.</div>}
      {err && <div style={{ color: "var(--coral)", fontSize: 12.5 }}>{err}</div>}
    </div>}
  </Modal>;
}
function hashStr(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + s.length.toString(36); }

// ───────── one product ─────────
const isExcludedBy = (terms) => { const t = (terms || []).map((x) => String(x).toLowerCase().trim()).filter((x) => x.length > 1).flatMap((x) => [x, x.replace(/\s+/g, "-"), x.replace(/\s+/g, "")]); return (r) => t.length > 0 && t.some((f) => `${r.url || ""} ${r.title || ""} ${r.body || ""}`.toLowerCase().includes(f)); };
// ───────── Programs ↔ review cards ─────────
// A card can be linked to several programs and a program to many cards. Whether
// a card is ours or a competitor comes from the card. The older single
// plm_review_products.program_id still counts as a link until it is unlinked.
export function RoleChip({ ours }) { return ours ? <Chip t="teal">Ours</Chip> : <Chip t="slate">Competitor</Chip>; }

async function linkedProgramIds(productId, legacyProgramId) {
  const { data } = await supabase.from("plm_program_review_links").select("program_id").eq("product_id", productId);
  return [...new Set([...(data || []).map((r) => r.program_id), ...(legacyProgramId ? [legacyProgramId] : [])])];
}
async function linkCards(orgId, userId, programId, productIds) {
  if (!productIds.length) return null;
  const { error } = await supabase.from("plm_program_review_links").upsert(productIds.map((id) => ({ org_id: orgId, program_id: programId, product_id: id, created_by: userId || null })), { onConflict: "program_id,product_id", ignoreDuplicates: true });
  return error?.message || null;
}
async function unlinkCard(programId, card) {
  const { error } = await supabase.from("plm_program_review_links").delete().eq("program_id", programId).eq("product_id", card.id);
  if (!error && card.program_id === programId) await supabase.from("plm_review_products").update({ program_id: null }).eq("id", card.id);
  return error?.message || null;
}

function ProgramLinks({ p, programs, onOpenProgram }) {
  const { orgId, user } = useAuth();
  const [ids, setIds] = useState(null); const [adding, setAdding] = useState(false); const [err, setErr] = useState(null);
  const load = useCallback(() => { linkedProgramIds(p.id, p.program_id).then(setIds); }, [p.id, p.program_id]);
  useEffect(load, [load]);
  if (!ids) return null;
  const byId = Object.fromEntries((programs || []).map((x) => [x.id, x]));
  const add = async (pid) => { setAdding(false); if (!pid) return; const e = await linkCards(orgId, user?.id, pid, [p.id]); setErr(e); load(); };
  const rm = async (pid) => { const e = await unlinkCard(pid, p); setErr(e); load(); };
  return <span className="pl-links">
    {ids.filter((id) => byId[id]).map((id) => <span key={id} className="pl-prog"><button className="rv-link" onClick={() => onOpenProgram?.(byId[id])} title="Open the program">{byId[id].name}</button><button className="pl-x" aria-label={`Unlink from ${byId[id].name}`} title="Unlink" onClick={() => rm(id)}><Icon name="x" size={11} /></button></span>)}
    {adding ? <select className="hw-input" style={{ width: "auto", height: 28, fontSize: 12.5 }} autoFocus value="" onChange={(e) => add(e.target.value)} onBlur={() => setAdding(false)} aria-label="Link to a program">
      <option value="">Link to a program…</option>{(programs || []).filter((x) => !ids.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </select> : <button className="hw-btn ghost sm" onClick={() => setAdding(true)}><Icon name="plus" size={13} />{ids.length ? "Program" : "Link to a program"}</button>}
    {err && <span style={{ color: "var(--coral)", fontSize: 12 }}>{err}</span>}
  </span>;
}

// The Reviews tab on a program: the review cards linked to it, ours first, then
// competitors, with the same read-outs, and ways to link existing cards or add new ones.
export function ProgramReviewsTab({ program, onOpenProgram }) {
  const { orgId, user } = useAuth();
  const { products, stats, reload } = useReviewData(orgId);
  const [links, setLinks] = useState(null); const [tick, setTick] = useState(0);
  const [programs, setPrograms] = useState([]);
  const [busy, setBusy] = useState({}); const [err, setErr] = useState(null); const [modal, setModal] = useState(null);
  useEffect(() => { if (!orgId) return; supabase.from("plm_programs").select("id,name").eq("org_id", orgId).is("deleted_at", null).order("name").then((r) => setPrograms(r.data || [])); }, [orgId]);
  useEffect(() => { supabase.from("plm_program_review_links").select("product_id").eq("program_id", program.id).then((r) => setLinks((r.data || []).map((x) => x.product_id))); }, [program.id, tick]);
  const refresh = () => { setTick((t) => t + 1); reload(); };
  const linked = useMemo(() => { if (!products || !links) return null; const set = new Set(links); return products.filter((p) => set.has(p.id) || p.program_id === program.id); }, [products, links, program.id]);
  const run = async (key, body) => { setBusy((b) => ({ ...b, [key]: true })); setErr(null); const r = await callReviews(body); setBusy((b) => ({ ...b, [key]: false })); if (!r.success) setErr(r.error); reload(); return r; };
  const unlink = async (p) => { const e = await unlinkCard(program.id, p); if (e) setErr(e); refresh(); };
  const added = async (row) => {
    setModal(null); if (!row?.id) return;
    const e = await linkCards(orgId, user?.id, program.id, [row.id]); if (e) setErr(e); refresh();
    setBusy((b) => ({ ...b, ["r" + row.id]: true }));
    if (row.asin) await callReviews({ action: "amazon_pull", product_id: row.id });
    const r = await callReviews({ action: "research", product_id: row.id });
    setBusy((b) => ({ ...b, ["r" + row.id]: false })); reload();
    if (r.success) await run("a" + row.id, { action: "analyze", product_id: row.id }); else setErr(r.error);
  };
  if (!linked) return <div className="rv" style={{ padding: "18px 28px" }}><style>{CSS}</style><div style={{ color: "var(--ink3)", fontSize: 13 }}>Loading reviews…</div></div>;
  const ours = linked.filter((p) => p.is_ours), comps = linked.filter((p) => !p.is_ours);
  const cat = linked[0]?.category || "other";
  const card = (p) => <ProductCard key={p.id} p={p} st={stats[p.id]} busy={busy} roleChip onOpen={() => setModal({ kind: "product", id: p.id })} onUnlink={() => unlink(p)}
    onResearch={() => run("r" + p.id, { action: "research", product_id: p.id }).then((r) => r.success && run("a" + p.id, { action: "analyze", product_id: p.id }))}
    onAnalyze={() => run("a" + p.id, { action: "analyze", product_id: p.id })} />;
  const section = (title, list, ours) => <section className="pl-sec">
    <div className="pl-head"><RoleChip ours={ours} /><h3>{title}</h3><span className="pl-n">{list.length}</span><span style={{ flex: 1 }} />
      <button className="hw-btn sm" onClick={() => setModal({ kind: "pick", ours })}><Icon name="link" size={13} />Link existing</button>
      <button className="hw-btn sm" onClick={() => setModal({ kind: "add", ours })}><Icon name="plus" size={13} />Add by Amazon link</button></div>
    {list.length ? <div className="rv-grid">{list.map(card)}</div> : <div className="pl-empty">{ours ? "None of our products is linked yet. Link the product this program changes or replaces, so its reviews sit beside the work." : "No competitors linked yet. Link the products this program has to beat."}</div>}
  </section>;
  return <div className="rv" style={{ padding: "18px 28px 40px" }}>
    <style>{CSS + PL_CSS + SV_CSS}</style>
    <div className="pl-intro"><div><b>Customer reviews for this program</b><span>Our products and the competitors it is measured against. Each card keeps its own read-out, and the program's AI agents can use them.</span></div></div>
    {err && <div className="rv-card" style={{ color: "var(--coral)", fontSize: 13 }}>{err}</div>}
    {section("Ours", ours, true)}
    {section("Competitors", comps, false)}
    <SurveyCompare products={linked} onOpen={(p) => setModal({ kind: "product", id: p.id })} />
    {modal?.kind === "pick" && <LinkPicker products={products} linked={linked} ours={modal.ours} onClose={() => setModal(null)} onSave={async (ids) => { const e = await linkCards(orgId, user?.id, program.id, ids); setModal(null); if (e) setErr(e); refresh(); }} />}
    {modal?.kind === "add" && <ProductForm initial={{ category: cat, is_ours: modal.ours }} programs={programs} existing={products} onClose={() => setModal(null)} onSaved={added} />}
    {modal?.kind === "product" && <ProductModal p={(products || []).find((x) => x.id === modal.id)} st={stats[modal.id]} programs={programs} busy={busy} run={run} onClose={() => { setModal(null); refresh(); }} onChanged={refresh} onOpenProgram={(pr) => { setModal(null); if (pr.id !== program.id) onOpenProgram?.(pr); }} />}
  </div>;
}

function LinkPicker({ products, linked, ours, onClose, onSave }) {
  const have = new Set(linked.map((p) => p.id));
  const [q, setQ] = useState(""); const [cat, setCat] = useState("all"); const [sel, setSel] = useState(() => new Set());
  const pool = (products || []).filter((p) => !!p.is_ours === !!ours && !have.has(p.id));
  const cats = REVIEW_CATS.filter(([k]) => pool.some((p) => p.category === k));
  const shown = pool.filter((p) => (cat === "all" || p.category === cat) && (!q || `${p.brand || ""} ${p.name} ${p.asin || ""}`.toLowerCase().includes(q.toLowerCase())));
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return <Modal title={ours ? "Link our products" : "Link competitor products"} onClose={onClose} width={680} footer={<><span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>{sel.size ? `${sel.size} selected` : "Pick one or more"}</span><button className="hw-btn primary" disabled={!sel.size} onClick={() => onSave([...sel])}>Link {sel.size || ""}</button></>}>
    <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
      <input className="hw-input" style={{ flex: 1, minWidth: 180 }} autoFocus placeholder="Search by brand, name or ASIN" value={q} onChange={(e) => setQ(e.target.value)} />
      <select className="hw-input" style={{ width: "auto" }} value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category"><option value="all">All categories</option>{cats.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
    </div>
    {!pool.length ? <div className="pl-empty">{ours ? "Every one of our tracked products is already linked, or none are tracked yet." : "Every competitor card is already linked, or none are tracked yet."} Add one with "Add by Amazon link".</div>
      : <div className="pl-pick">{shown.map((p) => <label key={p.id} className={"pl-row" + (sel.has(p.id) ? " on" : "")}>
        <input type="checkbox" checked={sel.has(p.id)} onChange={() => toggle(p.id)} />
        <span style={{ minWidth: 0, flex: 1 }}><b>{p.brand ? p.brand + " " : ""}{p.name}</b><small>{CAT_LABEL[p.category] || p.category}{p.published_rating != null ? ` · ${stars(p.published_rating)} from ${Number(p.published_count || 0).toLocaleString()}` : ""}{p.asin ? ` · ${p.asin}` : ""}{p.insights ? " · read" : ""}</small></span>
      </label>)}{!shown.length && <div className="pl-empty">Nothing matches.</div>}</div>}
  </Modal>;
}

const PL_CSS = `
.pl-intro{display:flex;gap:12px;align-items:flex-start;margin-bottom:14px}.pl-intro b{display:block;font-size:15px}.pl-intro span{display:block;font-size:13px;color:var(--ink3);margin-top:2px;max-width:70ch}
.pl-sec{margin-bottom:22px}.pl-head{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}.pl-head h3{margin:0;font-size:15px}.pl-n{font-size:12.5px;color:var(--ink3)}
.pl-empty{font-size:13px;color:var(--ink3);background:var(--surface);border:1px dashed var(--line2);border-radius:12px;padding:16px}
.pl-pick{display:flex;flex-direction:column;max-height:52vh;overflow:auto;border:1px solid var(--line);border-radius:10px}
.pl-row{display:flex;gap:10px;align-items:center;padding:9px 12px;border-top:1px solid var(--line);cursor:pointer;font-size:13px}.pl-row:first-child{border-top:none}.pl-row.on{background:color-mix(in srgb,var(--accent) 7%,transparent)}
.pl-row small{display:block;color:var(--ink3);font-size:12px}
.pl-links{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}
.pl-prog{display:inline-flex;align-items:center;gap:2px;border:1px solid var(--line);border-radius:999px;padding:2px 4px 2px 10px;font-size:12.5px}
.pl-x{border:none;background:none;color:var(--ink3);cursor:pointer;padding:2px;display:inline-flex;border-radius:999px}.pl-x:hover{color:var(--coral)}
`;

function ProductModal({ p, st, programs, busy, run, onClose, onChanged, onOpenProgram }) {
  const [sure, setSure] = useState(false);
  const [full, setFull] = useState(() => { try { return localStorage.getItem("plm.reviews.full") === "1"; } catch { return false; } });
  const toggleFull = () => setFull((v) => { try { localStorage.setItem("plm.reviews.full", v ? "0" : "1"); } catch {} return !v; });
  const [tab, setTab] = useState("readout"); const [revs, setRevs] = useState(null); const [f, setF] = useState({ stars: "all", source: "all", q: "" }); const [csv, setCsv] = useState(false); const [bvMsg, setBvMsg] = useState(null);
  const [expErr, setExpErr] = useState(null);
  const [rmSure, setRmSure] = useState(null); const [rmMsg, setRmMsg] = useState(null); const [revTick, setRevTick] = useState(0);
  useEffect(() => { if (!p || (tab !== "reviews" && tab !== "settings")) return; supabase.from("plm_reviews").select("id,rating,title,body,source,reviewed_at,url,meta,moderation").eq("product_id", p.id).order("reviewed_at", { ascending: false, nullsFirst: false }).limit(2000).then((r) => setRevs(r.data || [])); }, [p?.id, tab, st?.n, revTick]); // eslint-disable-line
  if (!p) return null;
  const ins = p.insights; const working = busy["r" + p.id] || busy["a" + p.id];
  const prog = (programs || []).find((x) => x.id === p.program_id);
  const excluded = isExcludedBy(p.exclude_terms);
  const exclRows = (revs || []).filter(excluded);
  const shown = (revs || []).filter((r) => (f.stars === "all" || (f.stars === "excluded" ? excluded(r) : f.stars === "unpub" ? !!r.moderation && r.moderation !== "approved" : f.stars === "low" ? r.rating <= 2 : f.stars === "mid" ? r.rating === 3 : r.rating >= 4)) && (f.source === "all" || r.source === f.source) && (!f.q || `${r.title || ""} ${r.body || ""} ${r.url || ""}`.toLowerCase().includes(f.q.toLowerCase())));
  const del = async () => { if (!sure) { setSure(true); return; } await supabase.from("plm_review_products").delete().eq("id", p.id); onChanged(); onClose(); };
  const bv = async () => { setBvMsg("Syncing…"); const r = await run("b" + p.id, { action: "bv_sync", product_id: p.id }); setBvMsg(r.success ? `${r.fetched.toLocaleString()} reviews from Bazaarvoice, ${r.saved.toLocaleString()} new.` : r.error); };
  const removeRows = async (ids, key) => {
    if (rmSure !== key) { setRmSure(key); return; }
    for (let i = 0; i < ids.length; i += 200) await supabase.from("plm_reviews").delete().in("id", ids.slice(i, i + 200));
    setRmSure(null); setRmMsg(`Removed ${ids.length} review${ids.length === 1 ? "" : "s"}.${ins ? " Read again to update the read-out." : ""}`); setRevTick((t) => t + 1); onChanged();
  };
  const exportReport = () => {
    setExpErr(null);
    const r = openReviewReport(async () => {
      const { data } = await supabase.from("plm_reviews").select("rating,title,body,source,reviewed_at,url").eq("product_id", p.id).order("reviewed_at", { ascending: false, nullsFirst: false }).limit(2000);
      return buildReviewReportHtml({ product: p, stats: st, reviews: data || [], program: prog });
    });
    if (r.error) setExpErr(r.error);
  };
  // Full product report: reviews, surveys, competitors, category opportunities and AI formula
  // recommendations (written first when missing or older than the read-out; 1-3 minutes).
  const fullReport = (rewrite) => {
    setExpErr(null);
    const r = openProductReport(async (status) => {
      let card = p;
      const stale = rewrite || !p.formula_recs || !p.formula_recs_at || (p.analyzed_at && p.formula_recs_at < p.analyzed_at);
      if (stale) {
        status("Writing formula recommendations from the reviews, survey, competitors and program data. This takes 1 to 3 minutes; keep this tab open.");
        const fr = await callReviews({ action: "formula", product_id: p.id });
        if (!fr.success) throw new Error(fr.error || "The formula recommendations didn't finish.");
        const { data: fresh } = await supabase.from("plm_review_products").select("*").eq("id", p.id).single();
        if (fresh) card = fresh;
        onChanged();
      }
      status("Gathering reviews, competitors and opportunities…");
      const [{ data: revs }, { data: comps }, { data: stats }, { data: runs }] = await Promise.all([
        supabase.from("plm_reviews").select("rating,title,body,source,reviewed_at,url,moderation").eq("product_id", p.id).order("reviewed_at", { ascending: false, nullsFirst: false }).limit(2000),
        supabase.from("plm_review_products").select("*").eq("org_id", card.org_id).eq("category", card.category).eq("is_ours", false).order("name"),
        supabase.from("plm_review_product_stats").select("*").eq("org_id", card.org_id),
        supabase.from("plm_agent_runs").select("result,finished_at,input").eq("org_id", card.org_id).eq("kind", "review_opps").eq("status", "done").order("created_at", { ascending: false }).limit(20),
      ]);
      const sm = Object.fromEntries((stats || []).map((x) => [x.product_id, x]));
      const opps = (runs || []).find((x) => x.input?.category === card.category);
      return buildProductReportHtml({ product: card, stats: sm[p.id] || st, reviews: revs || [], program: prog,
        competitors: (comps || []).map((c) => ({ p: c, st: sm[c.id] })), opps: opps ? { ...opps.result, finished_at: opps.finished_at } : null, recs: card.formula_recs });
    });
    if (r.error) setExpErr(r.error);
  };
  const tickets = st?.cx_n || 0; const rated = st?.rated_n || 0; const other = Math.max(0, (st?.n || 0) - tickets);
  const attrs = (ins?.attributes || []).slice().sort((a, b) => (b.mention_share || 0) - (a.mention_share || 0));
  return <Modal title={`${p.brand ? p.brand + " " : ""}${p.name}`} onClose={onClose} width={1000} full={full} onFull={toggleFull} footer={<>
    <span style={{ flex: 1, fontSize: 12.5, color: "var(--ink3)" }}>{expErr || (p.analyzed_at ? `Read-out from ${ago(p.analyzed_at)}` : "Not read yet")}</span>
    <button className="hw-btn" disabled={!ins} title={ins ? "This card's read-out as a PDF" : "Read the reviews first"} onClick={exportReport}><Icon name="download" size={14} />Reviews report</button>
    {p.is_ours && <button className="hw-btn" disabled={!ins} title={ins ? `Reviews, survey, competitors, opportunities and formula recommendations, to save as PDF and share.${p.formula_recs_at ? " Shift-click to rewrite the formula recommendations." : " Writes formula recommendations first (1 to 3 minutes)."}` : "Read the reviews first"} onClick={(e) => fullReport(e.shiftKey)}><Icon name="spark" size={14} />Full product report</button>}
    <button className="hw-btn" disabled={working} onClick={() => run("r" + p.id, { action: "research", product_id: p.id })}><Icon name="globe" size={14} />{busy["r" + p.id] ? "Researching…" : "Research the web"}</button>
    <button className="hw-btn primary" disabled={working || (!st?.n && !p.amazon_insights && !(p.surveys || []).length)} onClick={() => run("a" + p.id, { action: "analyze", product_id: p.id })}><Icon name="spark" size={14} />{busy["a" + p.id] ? "Reading…" : ins ? "Read again" : "Read the reviews"}</button>
  </>}>
    <div className={"pm" + (full ? " full" : "")}>
    <div className="pm-top">
      <Seg value={tab} options={[["readout", "Read-out"], ["reviews", `In Helm${st?.n ? ` (${st.n})` : ""}`], ["lab", "Lab"], ["settings", "Details"]]} onChange={setTab} />
      <RoleChip ours={p.is_ours} /><ProgramLinks p={p} programs={programs} onOpenProgram={onOpenProgram} />
      <span style={{ flex: 1 }} />
      <span className="pm-links">{(p.listings || []).slice(0, 4).map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{l.retailer || host(l.url)}{l.rating ? ` ${stars(l.rating)}` : ""}</a>)}</span>
    </div>

    {tab === "readout" && <>
      <div className="pm-stats">
        <div><small>Retailer rating</small><b>{p.published_rating != null ? stars(p.published_rating) : "—"}</b><span>{p.published_rating != null ? (() => { const rated = (p.listings || []).filter((l) => l.review_count); const amz = rated.find((l) => /amazon\./.test(l.url || "")); return `Star ratings only, ${Number(p.published_count || 0).toLocaleString()} across ${rated.length || "the"} listing page${rated.length === 1 ? "" : "s"}${amz && rated.length > 1 ? ` (Amazon ${Number(amz.review_count).toLocaleString()})` : ""}. No review text is read for this.`; })() : "Research the web to find it"}</span></div>
        <div><small>Stored in Helm</small><b>{(st?.n || 0).toLocaleString()}</b><span>{tickets.toLocaleString()} support ticket{tickets === 1 ? "" : "s"} · {other.toLocaleString()} review{other === 1 ? "" : "s"} and web quotes{rated ? ` (${rated} published with stars, avg ${stars(st.avg_rating)})` : ""}{st?.unpub_n ? `. Plus ${st.unpub_n.toLocaleString()} not published (rejected or pending): all feedback averages ${stars(st.all_avg)}, ${Math.round(((st.all_low_n || 0) / (st.all_rated_n || 1)) * 100)}% 1–2★ vs ${rated ? Math.round((st.low_n / rated) * 100) : 0}% published` : ""}</span></div>
        <div><small>Read-out</small><b>{ins ? ago(p.analyzed_at) : "—"}</b><span>{ins ? `Based on ${ins.based_on || 0} of the ${ins.stored || 0} entries in Helm${ins.amazon || p.amazon_insights ? ` and Amazon's topics (${approx(azReviews(p.amazon_insights))} Amazon reviews)` : ""}${(ins.surveys || []).length ? `, plus ${ins.surveys.map((x) => `the "${x.title}" survey (${x.completed} responses)`).join(" and ")}` : (p.surveys || []).length ? ". A survey was added since: read again to include it" : ""}. Shares are estimates.` : "Not read yet"}</span></div>
      </div>
      <AmazonTopics p={p} busy={busy} run={run} onChanged={onChanged} onDetails={() => setTab("settings")} />
      <SurveyPanel p={p} busy={busy} run={run} onChanged={onChanged} />
      {!ins ? <div className="pm-empty">{st?.n || p.amazon_insights || (p.surveys || []).length ? "Reviews are in. Read them to get themes, scores, unmet needs and product ideas." : `No reviews yet. ${p.is_ours ? "Sync Bazaarvoice or upload an export in Details, or research the web." : "Research the web to collect ratings and excerpts from retailers, Reddit and review sites, or upload an export."}`}</div> : <>
        <p className="pm-summary">{ins.summary}</p>
        <div className="pm-two">
          <section className="pm-card"><h4>Complaints</h4>{(ins.complaints || []).map((c, i) => <Theme key={i} c={c} col="var(--coral)" />)}</section>
          <section className="pm-card"><h4>Praise</h4>{(ins.praise || []).map((c, i) => <Theme key={i} c={c} col="var(--green)" />)}</section>
        </div>
        <section className="pm-card">
          <h4>Attribute scores <span>AI judgement, 1–5</span></h4>
          <p className="pm-note">These aren't star ratings. When the reviews are read, the AI scores how customers feel about each attribute from the entries in Helm (5 = clearly delighted). {tickets > other ? `Most entries here are support tickets, which are written when something goes wrong, so scores run lower than the ${p.published_rating != null ? stars(p.published_rating) + " " : ""}retailer rating. ` : ""}Use them to see which attributes are weakest, not as a rating.</p>
          <div className="pm-attrs">{attrs.map((a) => <div key={a.key} className="pm-attr">
            <div className="pm-attr-h"><b>{ATTR_LABEL[a.key] || a.key}</b><span className="pm-score" style={{ color: scoreCol(a.score) }}>{Number(a.score).toFixed(1)}<small>/5</small></span></div>
            <div className="pm-meter"><i style={{ width: `${(Number(a.score) / 5) * 100}%`, background: scoreCol(a.score) }} /></div>
            <div className="pm-ev">{a.mention_share != null && <em>{Math.round(a.mention_share)}% mention</em>}{a.evidence}</div>
          </div>)}</div>
        </section>
        <div className="pm-two">
          {(ins.unmet_needs || []).length > 0 && <section className="pm-card"><h4>Unmet needs</h4><ul className="pm-list">{ins.unmet_needs.map((x, i) => <li key={i}>{x}</li>)}</ul></section>}
          {(ins.language || []).length > 0 && <section className="pm-card"><h4>Customer language <span>for claims and copy</span></h4><div className="rv-chips">{ins.language.map((x, i) => <Chip key={i} t="slate">"{x}"</Chip>)}</div></section>}
        </div>
        {(ins.product_ideas || []).length > 0 && <section className="pm-card"><h4>Product ideas</h4><div className="pm-ideas">{ins.product_ideas.map((x, i) => { const [head, ...rest] = String(x.idea || "").split(/(?<=\.)\s+/); return <div key={i} className="pm-idea"><span className="pm-n">{i + 1}</span><div><b>{head}</b>{rest.length > 0 && <p>{rest.join(" ")}</p>}{x.evidence && <div className="pm-evq">{x.evidence}</div>}</div></div>; })}</div></section>}
      </>}
    </>}

    {tab === "reviews" && <div>
      {exclRows.length > 0 && <div className="pm-warn"><Icon name="alert" size={14} /><span><b>{exclRows.length}</b> stored review{exclRows.length === 1 ? " matches" : "s match"} the exclusions in Details ({(p.exclude_terms || []).join(", ")}). They're left out of read-outs.</span><button className="hw-btn sm" onClick={() => setF({ ...f, stars: "excluded" })}>Show them</button><button className={"hw-btn sm" + (rmSure === "excl" ? " danger" : "")} onClick={() => removeRows(exclRows.map((r) => r.id), "excl")}>{rmSure === "excl" ? `Click again to delete ${exclRows.length}` : "Delete them"}</button></div>}
      {rmMsg && <div className="pm-ok">{rmMsg}</div>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <Seg value={f.stars} options={[["all", "All"], ["low", "1–2★"], ["mid", "3★"], ["high", "4–5★"], ...(st?.unpub_n ? [["unpub", `Not published (${st.unpub_n.toLocaleString()})`]] : []), ...(exclRows.length ? [["excluded", "Excluded"]] : [])]} onChange={(v) => setF({ ...f, stars: v })} />
        <select className="hw-input" style={{ width: "auto", height: 32 }} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} aria-label="Source"><option value="all">All sources</option>{[...new Set((revs || []).map((r) => r.source))].map((s) => <option key={s} value={s}>{SRC_LABEL[s] || s}</option>)}</select>
        <input className="hw-input" style={{ flex: "1 1 180px", height: 32 }} placeholder="Search text or link" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        <button className="hw-btn sm" onClick={() => setCsv(true)}>Upload CSV</button>
      </div>
      {!revs ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>Loading…</div> : !shown.length ? <div style={{ fontSize: 13, color: "var(--ink3)" }}>No reviews match.</div> : <div className="pm-revs">{shown.slice(0, 300).map((r) => <div key={r.id} className={"rv-rev" + (excluded(r) ? " excl" : "")}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "var(--ink3)", flexWrap: "wrap" }}><b style={{ color: scoreCol(r.rating) }}>{r.rating != null ? `${r.rating}★` : r.source === "cx" ? "Ticket" : "–"}</b><span>{SRC_LABEL[r.source] || r.source}</span>{r.moderation === "rejected" && <Chip t="coral">Not published · rejected</Chip>}{r.moderation === "pending" && <Chip t="amber">Not published · pending</Chip>}{excluded(r) && <Chip t="amber">Excluded</Chip>}{r.meta?.solicited && <span title="The customer was emailed and asked for a review">asked</span>}{r.meta?.incentivized && <span style={{ color: "var(--amber)" }}>incentivised</span>}{r.meta?.recommended === false && <span style={{ color: "var(--coral)" }}>wouldn't recommend</span>}{(r.meta?.quality != null || r.meta?.value != null) && <span>{[r.meta.quality != null && `Quality ${r.meta.quality}`, r.meta.value != null && `Value ${r.meta.value}`].filter(Boolean).join(" · ")}</span>}{r.reviewed_at && <span>{r.reviewed_at}</span>}{r.url && <a href={r.url} target="_blank" rel="noreferrer" style={{ color: "var(--accent-ink)" }}>{host(r.url)}</a>}
          <span style={{ flex: 1 }} /><button className={"pm-rm" + (rmSure === r.id ? " on" : "")} onClick={() => removeRows([r.id], r.id)} title="Delete this review from Helm">{rmSure === r.id ? "Click again to delete" : <Icon name="trash" size={13} />}</button></div>
        {r.title && <div style={{ fontWeight: 650, marginTop: 2 }}>{r.title}</div>}<div style={{ color: "var(--ink2)", marginTop: 2, lineHeight: 1.5 }}>{r.body}</div>
      </div>)}{shown.length > 300 && <div style={{ fontSize: 12, color: "var(--ink3)", padding: 8 }}>Showing 300 of {shown.length}. Narrow the filter to see more.</div>}</div>}
    </div>}
    {tab === "lab" && <LabProductPanel product={p} />}
    {tab === "settings" && <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <ProductForm initial={{ ...p, urls: (p.listings || []).map((l) => l.url).join("\n") }} programs={programs} onSaved={onChanged} />
      {p.is_ours && <div className="rv-card" style={{ padding: 12 }}><b>Bazaarvoice</b><div style={{ fontSize: 12.5, color: "var(--ink3)", margin: "4px 0 8px" }}>Pulls every review for this product's Bazaarvoice ID. Needs the Conversations API passkey in Secret Manager.</div><button className="hw-btn sm" disabled={!p.bv_product_id || busy["b" + p.id]} onClick={bv}>Sync from Bazaarvoice</button>{bvMsg && <span style={{ fontSize: 12.5, marginLeft: 8 }}>{bvMsg}</span>}</div>}
      <div><button className="hw-btn sm" onClick={() => setCsv(true)}>Upload a CSV of reviews</button> <button className="hw-btn ghost sm" style={{ color: "var(--coral)" }} onClick={del}>{sure ? "Click again to remove it and its reviews" : "Remove this product"}</button></div>
    </div>}
    </div>
    {csv && <CsvModal products={[p]} cat={p.category} fixedProduct={p} onClose={() => setCsv(false)} onDone={onChanged} />}
  </Modal>;
}
function Theme({ c, col }) {
  return <div className="pm-theme">
    <div className="pm-theme-h"><b>{c.theme}</b>{c.share != null && <span>{Math.round(c.share)}%</span>}</div>
    {c.share != null && <div className="pm-meter thin"><i style={{ width: `${Math.min(100, c.share)}%`, background: col }} /></div>}
    {(c.quotes || []).slice(0, 2).map((q, i) => <div key={i} className="rv-q">"{q}"</div>)}
  </div>;
}

// ───────── Amazon review topics ─────────
// Amazon's own analysis of every review of the ASIN over six months (Customer Feedback
// API, directly or through Helium 10): what customers raise, how often, and how much
// it moves the star rating.
function AmazonTopics({ p, busy, run, onChanged, onDetails }) {
  const [msg, setMsg] = useState(null); const [imp, setImp] = useState(false);
  const ai = p.amazon_insights;
  const pull = async () => { setMsg(null); const r = await run("z" + p.id, { action: "amazon_pull", product_id: p.id }); setMsg(r.success ? null : r.error); };
  if (!ai) return <section className="pm-card">
    <div className="az-h"><h4>Amazon review topics</h4></div>
    {!p.asin ? <div className="az-empty"><span>Add this product's Amazon link or ASIN to see what all its Amazon reviews say: the topics customers raise, how often, and how much each moves the star rating.</span><button className="hw-btn sm" onClick={onDetails}>Add Amazon link</button></div>
      : <div className="az-empty"><span>Linked to <a href={amazonUrl(p.asin)} target="_blank" rel="noreferrer" style={{ color: "var(--accent-ink)" }}>{p.asin}</a>. Pull Amazon's topics, or import a Helium 10 file.</span><button className="hw-btn sm" disabled={busy["z" + p.id]} onClick={pull}>{busy["z" + p.id] ? "Pulling…" : "Pull from Amazon"}</button><button className="hw-btn sm" onClick={() => setImp(true)}>Import file</button></div>}
    {msg && <div style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 8 }}>{msg}</div>}
    {imp && <AmazonImportModal products={[p]} cat={p.category} fixed={p} onClose={() => setImp(false)} onDone={onChanged} run={run} />}
  </section>;
  const src = ai.source === "amazon" ? "Amazon" : "Amazon, via Helium 10";
  return <section className="pm-card">
    <div className="az-h"><h4>Amazon review topics <span>{src}</span></h4><span className="sp" />
      <button className="hw-btn ghost sm" disabled={busy["z" + p.id]} onClick={pull} title="Pull the latest from Amazon">{busy["z" + p.id] ? "Pulling…" : "Refresh"}</button><button className="hw-btn ghost sm" onClick={() => setImp(true)}>Import file</button></div>
    <div className="az-sub"><b style={{ color: "var(--ink2)" }}>Amazon only: about {(azReviews(ai) || 0).toLocaleString()} reviews</b> of <a href={amazonUrl(ai.asin)} target="_blank" rel="noreferrer" style={{ color: "var(--accent-ink)" }}>{ai.asin}</a>{ai.from ? ` written ${fmtDate(ai.from)} to ${fmtDate(ai.to)}` : ""}, analysed by Amazon{ai.rating ? ` (the listing has ${stars(ai.rating)} from ${Number(ai.review_count || 0).toLocaleString()} ratings all-time)` : ""}. Amazon groups what reviews say into topics. The % is the share of complaining (or praising) reviews that raise it, and the ★ figure is how much the topic moves the product's star rating.{p.amazon_insights_at ? ` Updated ${ago(p.amazon_insights_at)}.` : ""}</div>
    {msg && <div style={{ fontSize: 12.5, color: "var(--ink2)", marginBottom: 8 }}>{msg}</div>}
    <div className="pm-two">
      <div><div style={{ fontSize: 12, fontWeight: 700, color: "var(--coral)", marginBottom: 6 }}>COMPLAINTS</div>{ai.negative.slice(0, 6).map((t) => <AzTopic key={t.topic} t={t} neg />)}</div>
      <div><div style={{ fontSize: 12, fontWeight: 700, color: "var(--green)", marginBottom: 6 }}>PRAISE</div>{ai.positive.slice(0, 6).map((t) => <AzTopic key={t.topic} t={t} />)}</div>
    </div>
    {imp && <AmazonImportModal products={[p]} cat={p.category} fixed={p} onClose={() => setImp(false)} onDone={onChanged} run={run} />}
  </section>;
}
function AzTopic({ t, neg }) {
  const col = neg ? "var(--coral)" : "var(--green)";
  // Amazon reports one star effect per topic for both sides, so only show it where it points the way of the side.
  const imp = t.impact != null && (neg ? t.impact < 0 : t.impact > 0) ? t.impact : null;
  return <div className="az-t">
    <div className="az-th"><b>{t.topic}</b>
      {imp != null && <span className={"az-imp " + (neg ? "neg" : "pos")} title={neg ? "How much this pulls the star rating down" : "How much this lifts the star rating"}>{imp > 0 ? "+" : ""}{imp.toFixed(2)}★</span>}
      <span className="az-n">{t.share != null ? `${Math.round(t.share)}%` : ""}{t.mentions != null ? ` · ${t.mentions.toLocaleString()} reviews` : ""}</span></div>
    {t.share != null && <div className="pm-meter thin"><i style={{ width: `${Math.min(100, t.share)}%`, background: col }} /></div>}
    {(t.snippets || []).slice(0, 2).map((q, i) => <div key={i} className="rv-q" style={{ marginTop: 6 }}>"{q}"</div>)}
    {(t.subtopics || []).length > 1 && <div className="az-subs">{t.subtopics.slice(0, 3).map((x) => <span key={x.name}>{x.name}{x.mentions ? ` · ${x.mentions}` : ""}</span>)}</div>}
  </div>;
}

// Import Amazon review topics (a Helium 10 review analysis, or Customer Feedback API
// JSON): one file can hold several products; each is matched to a card by ASIN, or
// picked, or added as a new card.
function azItems(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.items) ? raw.items : [raw];
  return list.map((x) => x?.data && (x.data.topics_mentions || x.data.asin) ? x.data : x).filter((x) => x && typeof x === "object").map((d) => {
    const tm = d.topics_mentions || d.topics_star_rating_impact || {};
    return { data: d, asin: parseAsin(d.asin || tm.asin), name: tm.itemName || d.listing?.title || "", brand: d.listing?.brand || "", rating: d.listing?.rating, count: d.listing?.review_count };
  }).filter((x) => x.asin);
}
const words = (v) => new Set(String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length > 2));
function guessCard(it, cards) {
  const byAsin = cards.find((c) => c.asin === it.asin); if (byAsin) return byAsin.id;
  const iw = words(`${it.brand} ${it.name}`); let best = null, bestS = 0;
  for (const c of cards) { if (c.asin) continue; const cw = words(`${c.brand || ""} ${c.name}`); if (!cw.size) continue; const brandHit = c.brand && iw.has(String(c.brand).toLowerCase().split(/\s+/)[0]); const inter = [...cw].filter((w) => iw.has(w)).length; const sc = (brandHit ? 1 : 0) + inter / cw.size; if (sc > bestS) { bestS = sc; best = c; } }
  return bestS >= 1.5 ? best.id : "new";
}
function AmazonImportModal({ products, cat, fixed, onClose, onDone, run }) {
  const { orgId, user } = useAuth();
  const cards = (products || []).filter((c) => fixed || c.category === cat);
  const [items, setItems] = useState(null); const [map, setMap] = useState({}); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false); const [log, setLog] = useState([]); const [read, setRead] = useState(true);
  const load = async (file) => {
    setErr(null); setLog([]);
    try {
      const list = azItems(JSON.parse(await file.text()));
      if (!list.length) { setErr("No Amazon review topics in that file."); return; }
      setItems(list); setMap(Object.fromEntries(list.map((it) => [it.asin, fixed ? (list.length === 1 || it.asin === fixed.asin ? fixed.id : "skip") : guessCard(it, cards)])));
    } catch { setErr("That file isn't JSON. Export the Helium 10 review analysis (or Amazon's Customer Feedback response) as JSON."); }
  };
  const go = async () => {
    setBusy(true); const out = []; const toRead = [];
    for (const it of items) {
      let id = map[it.asin]; if (!id || id === "skip") continue;
      if (id === "new") {
        const { data, error } = await supabase.from("plm_review_products").insert({ org_id: orgId, created_by: user?.id || null, name: `Amazon ${it.asin}`, brand: it.brand || null, category: cat, is_ours: /earth ?breeze/i.test(`${it.brand} ${it.name}`), asin: it.asin, listings: [] }).select().single();
        if (error) { out.push(`${it.asin}: ${error.message}`); setLog([...out]); continue; }
        id = data.id;
      }
      const card = cards.find((c) => c.id === id);
      const r = await callReviews({ action: "amazon_import", product_id: id, data: it.data, source: "helium10", relink: !!card?.asin && card.asin !== it.asin });
      out.push(r.success ? `${card ? (card.brand ? card.brand + " " : "") + card.name : it.brand + " (new card)"}: ${r.negative} complaint and ${r.positive} praise topics` : `${it.asin}: ${r.error}`);
      if (r.success) toRead.push(id);
      setLog([...out]);
    }
    onDone?.();
    if (read && toRead.length) { out.push(`Reading ${toRead.length} card${toRead.length === 1 ? "" : "s"} again with the new topics…`); setLog([...out]); await Promise.all(toRead.map((id) => run("a" + id, { action: "analyze", product_id: id }))); out.push("Done."); setLog([...out]); }
    setBusy(false); onDone?.();
  };
  const ready = items && Object.values(map).some((v) => v && v !== "skip");
  return <Modal title="Import Amazon review topics" onClose={onClose} width={760} footer={items && !log.length ? <><label style={{ flex: 1, display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />Read the reviews again afterwards</label><button className="hw-btn primary" disabled={busy || !ready} onClick={go}>Import</button></> : log.length && !busy ? <button className="hw-btn primary" onClick={onClose}>Done</button> : null}>
    {!items ? <div className="az-add">
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)", lineHeight: 1.5 }}>A Helium 10 review analysis (JSON) for one product or several. Ask Claude to "pull the Amazon review topics for these ASINs from Helium 10" and drop the file here. Each product is matched to its card by ASIN.</p>
      <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} aria-label="Amazon topics file" />
      {err && <div style={{ color: "var(--coral)", fontSize: 12.5 }}>{err}</div>}
    </div> : log.length ? <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>{log.map((l, i) => <div key={i}>{l}</div>)}</div> : <div>
      {items.map((it) => <div key={it.asin} className="az-row">
        <div style={{ minWidth: 0 }}><b style={{ fontSize: 13.5 }}>{it.name ? it.name.slice(0, 90) : it.asin}</b><small>{it.asin}{it.rating ? ` · ${stars(it.rating)} from ${Number(it.count || 0).toLocaleString()} ratings` : ""}</small></div>
        <select className="hw-input" value={map[it.asin] || "skip"} onChange={(e) => setMap({ ...map, [it.asin]: e.target.value })} aria-label={`Card for ${it.asin}`}>
          {!fixed && <option value="new">Add as a new card</option>}<option value="skip">Skip</option>
          {cards.map((c) => <option key={c.id} value={c.id}>{c.brand ? c.brand + " " : ""}{c.name}{c.asin && c.asin !== it.asin ? ` (linked to ${c.asin})` : ""}</option>)}
        </select>
      </div>)}
    </div>}
  </Modal>;
}
