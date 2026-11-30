"use client";
// Scoreboard → Channels: revenue and orders by sales channel (Shopify web, TikTok Shop,
// Amazon, ...) by day, week or month. Reads the warehouse copies through the
// wh_channel_daily views (migration 040).
import { useState, useEffect, useMemo } from "react";
import { supabase } from "../lib/supabase";
import { T } from "../tokens";

const CHANNELS = [
  { key: "web",        label: "Shopify (web)",          color: "#4f7fff", note: "Website orders, incl. subscription renewals" },
  { key: "amazon",     label: "Amazon",                 color: "#f97316", note: "From the scorecard: Amazon revenue and orders" },
  { key: "tiktok",     label: "TikTok Shop",            color: "#ec4899", note: "Shopify orders with source TikTok" },
  { key: "amazon_mcf", label: "Shopify via Amazon MCF", color: "#a855f7", note: "Shopify orders with source Amazon" },
  { key: "draft",      label: "Draft orders (CS)",      color: "#94a3b8", note: "Shopify draft orders" },
  { key: "other",      label: "Shopify (other)",        color: "#64748b", note: "Any other Shopify source" },
];
const CH = Object.fromEntries(CHANNELS.map(c => [c.key, c]));
const ORDER_TYPES = [["all", "All orders"], ["new_subscription", "New subscriptions"], ["recurring", "Recurring"], ["one_time", "One-time"]];
const RANGES = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["mtd", "Month to date"], ["qtd", "Quarter to date"], ["ytd", "Year to date"], ["365", "Last 12 months"], ["custom", "Custom"]];
const MEASURES = [["net_revenue", "Net revenue"], ["orders", "Orders"], ["aov", "Avg order"]];

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 864e5);
const money = (v, compact = true) => {
  if (v == null || isNaN(v)) return "-";
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  if (compact && a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (compact && a >= 1e4) return `${s}$${(a / 1e3).toFixed(1)}K`;
  return `${s}$${a.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
};
const num = (v) => v == null || isNaN(v) ? "-" : Math.round(v).toLocaleString("en-US");
const pct = (v) => v == null || !isFinite(v) ? null : `${v >= 0 ? "▲" : "▼"} ${Math.abs(v).toFixed(1)}%`;

function periodKey(date, grain) {
  if (grain === "day") return date;
  if (grain === "month") return date.slice(0, 7);
  const d = new Date(date + "T00:00:00Z"); const dow = (d.getUTCDay() + 6) % 7; // Monday start
  d.setUTCDate(d.getUTCDate() - dow); return iso(d);
}
function periodLabel(k, grain) {
  if (grain === "month") { const [y, m] = k.split("-"); return new Date(Date.UTC(+y, +m - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }); }
  const d = new Date(k + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return grain === "week" ? `Week of ${d}` : new Date(k + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}
function rangeFor(preset, last, custom) {
  if (preset === "custom") return { from: custom.from, to: custom.to };
  const [y, m] = [last.slice(0, 4), last.slice(5, 7)];
  if (preset === "mtd") return { from: `${y}-${m}-01`, to: last };
  if (preset === "qtd") return { from: `${y}-${String(Math.floor((+m - 1) / 3) * 3 + 1).padStart(2, "0")}-01`, to: last };
  if (preset === "ytd") return { from: `${y}-01-01`, to: last };
  return { from: addDays(last, -(+preset - 1)), to: last };
}

async function fetchAll(build) {
  const out = []; const page = 1000;
  for (let i = 0; i < 200; i++) {
    const { data, error } = await build().range(i * page, i * page + page - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < page) break;
  }
  return out;
}

function Bars({ values, color, height = 34 }) {
  if (!values.length) return null;
  const max = Math.max(...values, 1), w = 300, bw = w / values.length;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} style={{ width: "100%", height }} preserveAspectRatio="none" aria-hidden="true">
      {values.map((v, i) => { const h = Math.max(v > 0 ? 1.5 : 0, (v / max) * height); return <rect key={i} x={i * bw + 0.5} y={height - h} width={Math.max(1, bw - 1.5)} height={h} fill={color} opacity={i === values.length - 1 ? 1 : 0.75} rx={1} />; })}
    </svg>
  );
}

export default function ScoreboardChannels() {
  const [last, setLast] = useState(null);
  const [preset, setPreset] = useState("30");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const [grain, setGrain] = useState("day");
  const [country, setCountry] = useState("all");
  const [orderType, setOrderType] = useState("all");
  const [measure, setMeasure] = useState("net_revenue");
  const [countries, setCountries] = useState([]);
  const [rows, setRows] = useState([]);
  const [prevRows, setPrevRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    (async () => {
      const [{ data: l, error: e1 }, { data: cs }] = await Promise.all([
        supabase.from("wh_channel_daily_all").select("date").order("date", { ascending: false }).limit(1),
        supabase.from("wh_channel_countries").select("country,net_revenue").order("net_revenue", { ascending: false }).limit(60),
      ]);
      if (e1) { setError(e1.message); setLoading(false); return; }
      const d = l?.[0]?.date || iso(new Date(Date.now() - 864e5));
      setLast(d); setCustom({ from: addDays(d, -29), to: d });
      setCountries((cs || []).filter(c => Number(c.net_revenue) > 0).map(c => c.country));
    })();
  }, []);

  const range = useMemo(() => last ? rangeFor(preset, last, custom) : null, [last, preset, custom]);

  useEffect(() => {
    if (!range?.from || !range?.to || range.from > range.to) return;
    let stale = false;
    (async () => {
      setLoading(true); setError(null);
      const len = daysBetween(range.from, range.to) + 1;
      const pFrom = addDays(range.from, -len), pTo = addDays(range.from, -1);
      const q = (from, to) => () => {
        let b = supabase.from(country === "all" ? "wh_channel_daily_all" : "wh_channel_daily")
          .select("date,channel,order_type,orders,net_revenue").gte("date", from).lte("date", to).order("date");
        if (country !== "all") b = b.eq("country", country);
        if (orderType !== "all") b = b.eq("order_type", orderType);
        return b;
      };
      try {
        const [cur, prev] = await Promise.all([fetchAll(q(range.from, range.to)), fetchAll(q(pFrom, pTo))]);
        if (!stale) { setRows(cur); setPrevRows(prev); }
      } catch (e) { if (!stale) setError(e.message || String(e)); }
      if (!stale) setLoading(false);
    })();
    return () => { stale = true; };
  }, [range, country, orderType]);

  const model = useMemo(() => {
    const sum = (rs) => { const t = {}; for (const r of rs) { const k = CH[r.channel] ? r.channel : "other"; t[k] = t[k] || { orders: 0, rev: 0 }; t[k].orders += Number(r.orders || 0); t[k].rev += Number(r.net_revenue || 0); } return t; };
    const tot = sum(rows);
    // Only compare when the prior period is fully covered by the data.
    const len = range ? daysBetween(range.from, range.to) + 1 : 0;
    const prevMin = prevRows.reduce((m, r) => (m == null || r.date < m ? r.date : m), null);
    const prevOk = range && prevMin && prevMin <= addDays(range.from, -len + 1);
    const prev = prevOk ? sum(prevRows) : {};
    const periods = {};
    for (const r of rows) {
      const p = periodKey(r.date, grain), k = CH[r.channel] ? r.channel : "other";
      periods[p] = periods[p] || {}; periods[p][k] = periods[p][k] || { orders: 0, rev: 0 };
      periods[p][k].orders += Number(r.orders || 0); periods[p][k].rev += Number(r.net_revenue || 0);
    }
    const keys = Object.keys(periods).sort();
    const active = CHANNELS.filter(c => tot[c.key] && (tot[c.key].rev || tot[c.key].orders));
    const grand = active.reduce((s, c) => s + tot[c.key].rev, 0);
    const grandOrders = active.reduce((s, c) => s + tot[c.key].orders, 0);
    return { tot, prev, periods, keys, active, grand, grandOrders };
  }, [rows, prevRows, grain, range]);

  const cell = (v) => !v ? null : measure === "orders" ? v.orders : measure === "aov" ? (v.orders ? v.rev / v.orders : null) : v.rev;
  const fmtCell = (x) => x == null ? "-" : measure === "orders" ? num(x) : money(x, false);

  const exportCsv = () => {
    const head = ["Period", ...model.active.map(c => c.label), "Total"];
    const lines = [head, ...model.keys.map(k => {
      const p = model.periods[k]; const all = model.active.reduce((a, c) => ({ orders: a.orders + (p[c.key]?.orders || 0), rev: a.rev + (p[c.key]?.rev || 0) }), { orders: 0, rev: 0 });
      return [k, ...model.active.map(c => { const v = cell(p[c.key]); return v == null ? "" : (measure === "orders" ? v : v.toFixed(2)); }), (() => { const v = cell(all); return v == null ? "" : (measure === "orders" ? v : v.toFixed(2)); })()];
    })];
    const csv = lines.map(r => r.map(x => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `revenue-by-channel_${range.from}_${range.to}_${grain}_${measure}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };

  const sel = { padding: "5px 8px", fontSize: 12, background: T.surface2, color: T.text, border: `1px solid ${T.border}`, borderRadius: 6 };
  const seg = (opts, val, set) => (
    <div style={{ display: "flex", background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, overflow: "hidden" }}>
      {opts.map(([k, l]) => <button key={k} onClick={() => set(k)} aria-pressed={val === k} style={{ padding: "5px 10px", fontSize: 12, fontWeight: 600, border: "none", cursor: "pointer", background: val === k ? T.accent : "transparent", color: val === k ? "#fff" : T.text3 }}>{l}</button>)}
    </div>
  );
  const th = { padding: "8px 10px", fontSize: 11, fontWeight: 600, color: T.text3, textAlign: "right", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap", position: "sticky", top: 0, background: T.surface };
  const td = { padding: "7px 10px", fontSize: 12, textAlign: "right", borderBottom: `1px solid ${T.border}`, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <select value={preset} onChange={e => setPreset(e.target.value)} style={sel} aria-label="Date range">{RANGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {preset === "custom" && <>
          <input type="date" value={custom.from} max={last || undefined} onChange={e => setCustom(c => ({ ...c, from: e.target.value }))} style={sel} aria-label="From" />
          <span style={{ fontSize: 12, color: T.text3 }}>to</span>
          <input type="date" value={custom.to} max={last || undefined} onChange={e => setCustom(c => ({ ...c, to: e.target.value }))} style={sel} aria-label="To" />
        </>}
        {seg([["day", "Day"], ["week", "Week"], ["month", "Month"]], grain, setGrain)}
        <select value={country} onChange={e => setCountry(e.target.value)} style={sel} aria-label="Country">
          <option value="all">All countries</option>{countries.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={orderType} onChange={e => setOrderType(e.target.value)} style={sel} aria-label="Order type">{ORDER_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <div style={{ flex: 1 }} />
        {range && <span style={{ fontSize: 12, color: T.text3 }}>{range.from} to {range.to}{loading ? " · loading…" : ""}</span>}
      </div>

      {error && <div style={{ padding: 12, borderRadius: 8, background: "#ef444418", color: "#ef4444", fontSize: 12 }}>Couldn't load channel data: {error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 12 }}>
        {model.active.map(c => {
          const t = model.tot[c.key], p = model.prev[c.key];
          const ch = p && p.rev ? (t.rev - p.rev) / Math.abs(p.rev) * 100 : null;
          const spark = model.keys.map(k => model.periods[k][c.key]?.rev || 0);
          return (
            <div key={c.key} title={c.note} style={{ background: T.surface, border: `1px solid ${T.border}`, borderTop: `3px solid ${c.color}`, borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: T.text3, textTransform: "uppercase", letterSpacing: 0.5, display: "flex", justifyContent: "space-between", gap: 6 }}>
                <span>{c.label}</span><span>{model.grand ? `${(t.rev / model.grand * 100).toFixed(1)}%` : ""}</span>
              </div>
              <div style={{ fontSize: 24, fontWeight: 800, color: T.text, lineHeight: 1.1 }}>{money(t.rev)}</div>
              <div style={{ fontSize: 12, color: T.text2 }}>{num(t.orders)} orders · {t.orders ? money(t.rev / t.orders, false) : "-"} avg</div>
              <div style={{ fontSize: 11, fontWeight: 600, color: ch == null ? T.text3 : ch >= 0 ? "#22c55e" : "#ef4444" }}>{ch == null ? "No full prior period to compare" : `${pct(ch)} vs prior ${daysBetween(range.from, range.to) + 1} days`}</div>
              <Bars values={spark} color={c.color} />
            </div>
          );
        })}
        {!loading && !model.active.length && !error && <div style={{ fontSize: 13, color: T.text3, padding: 20 }}>No sales in this range.</div>}
      </div>

      {model.active.length > 0 && (
        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 12, overflow: "hidden" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "12px 14px", borderBottom: `1px solid ${T.border}` }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: T.text }}>By {grain}</div>
            {seg(MEASURES, measure, setMeasure)}
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 12, color: T.text3 }}>{money(model.grand)} · {num(model.grandOrders)} orders</span>
            <button onClick={exportCsv} style={{ ...sel, cursor: "pointer", fontWeight: 600, color: T.accent }}>Export CSV</button>
          </div>
          <div style={{ overflow: "auto", maxHeight: 520 }}>
            <table style={{ borderCollapse: "collapse", width: "100%" }}>
              <thead><tr>
                <th style={{ ...th, textAlign: "left" }}>Period</th>
                {model.active.map(c => <th key={c.key} style={th}><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: c.color, marginRight: 6 }} />{c.label}</th>)}
                <th style={th}>Total</th>
              </tr></thead>
              <tbody>
                {[...model.keys].reverse().map(k => {
                  const p = model.periods[k];
                  const all = model.active.reduce((a, c) => ({ orders: a.orders + (p[c.key]?.orders || 0), rev: a.rev + (p[c.key]?.rev || 0) }), { orders: 0, rev: 0 });
                  return (
                    <tr key={k}>
                      <td style={{ ...td, textAlign: "left", color: T.text2 }}>{periodLabel(k, grain)}</td>
                      {model.active.map(c => <td key={c.key} style={{ ...td, color: T.text }}>{fmtCell(cell(p[c.key]))}</td>)}
                      <td style={{ ...td, fontWeight: 700, color: T.text }}>{fmtCell(cell(all))}</td>
                    </tr>
                  );
                })}
                <tr>
                  <td style={{ ...td, textAlign: "left", fontWeight: 700, color: T.text }}>Total</td>
                  {model.active.map(c => <td key={c.key} style={{ ...td, fontWeight: 700, color: T.text }}>{fmtCell(cell(model.tot[c.key]))}</td>)}
                  <td style={{ ...td, fontWeight: 700, color: T.text }}>{fmtCell(cell({ orders: model.grandOrders, rev: model.grand }))}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div style={{ fontSize: 11, color: T.text3, lineHeight: 1.6 }}>
        Complete days through {last || "-"}, from the data warehouse (synced daily). Shopify channels are net revenue after discounts and refunds, split by each order's Shopify source; TikTok Shop is orders whose source is TikTok.
        Amazon is the scorecard's Amazon revenue and orders (the same figures in Revenue on the Overview), so it shows under All orders and One-time only. Weeks start Monday. Changes compare with the same number of days just before the range.
      </div>
    </div>
  );
}
