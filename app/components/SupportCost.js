"use client";
// Support > Analytics: Customer Delight cost per ticket. Salaries come from the
// department's QuickBooks account (60013 Customer Success); tickets closed come from
// Gorgias statistics. Served by POST /zbb (action cx_cost), so only the people who
// can see the zero-based budget see this.
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

const money = (v, d = 0) => (v == null ? "–" : `$${Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d })}`);
const int = (v) => (v == null ? "–" : Number(v).toLocaleString());
const label = (m) => new Date(m + "-01T00:00:00").toLocaleDateString(undefined, { month: "short", year: "2-digit" });

export default function SupportCost({ T }) {
  const [d, setD] = useState(null); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false); const [months, setMonths] = useState(12);
  const load = async (extra = {}) => {
    setBusy(true); setErr(null);
    const { data, error } = await supabase.functions.invoke("zbb", { body: { action: "cx_cost", months, ...extra } });
    setBusy(false);
    if (error) { let m = error.message; try { const j = await error.context?.json?.(); if (j?.error) m = j.error; } catch {} setErr(m); return; }
    setD(data); if (data?.error) setErr(data.error);
  };
  useEffect(() => { load(); }, [months]); // eslint-disable-line

  const rows = d?.rows || [];
  const done = rows.filter((r) => r.cost_per_ticket != null && !r.partial);
  const last3 = done.slice(-3);
  const avg = (xs, k) => (xs.length ? xs.reduce((a, r) => a + r[k], 0) / xs.length : null);
  const cpt3 = last3.length ? last3.reduce((a, r) => a + r.salaries, 0) / last3.reduce((a, r) => a + r.tickets_closed, 0) : null;
  const maxC = Math.max(1, ...rows.map((r) => r.cost_per_ticket || 0));
  const maxT = Math.max(1, ...rows.map((r) => r.tickets_closed || 0));
  const W = 720, H = 200, pad = 28, bw = (W - pad * 2) / Math.max(1, rows.length);
  const card = { border: `1px solid ${T.border}`, borderRadius: 10, padding: "10px 12px", background: T.surface };
  return (
    <div style={{ ...card, padding: 16, marginBottom: 20 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700 }}>Customer Delight cost per ticket</h3>
        <span style={{ fontSize: 11, color: T.text3, border: `1px solid ${T.border}`, borderRadius: 10, padding: "1px 8px" }}>Private: visible to zero-based budget owners</span>
        <span style={{ flex: 1 }} />
        <select value={months} onChange={(e) => setMonths(Number(e.target.value))} style={{ fontSize: 12, padding: "4px 6px", borderRadius: 6, border: `1px solid ${T.border}`, background: T.surface, color: T.text }} aria-label="Months">
          {[6, 12, 18, 24].map((n) => <option key={n} value={n}>Last {n} months</option>)}
        </select>
        <button onClick={() => load({ force: true })} disabled={busy} style={{ fontSize: 12, padding: "5px 10px", borderRadius: 6, border: `1px solid ${T.border}`, background: T.surface, color: T.text, cursor: "pointer" }}>{busy ? "Loading…" : "Refresh from Gorgias"}</button>
      </div>
      <div style={{ fontSize: 12, color: T.text3, marginBottom: 12, lineHeight: 1.5 }}>
        Salaries from QuickBooks ({d?.account || "60013 Customer Success"}), the whole Customer Delight department including leadership and the order-processing team, before payroll taxes and benefits (booked company-wide). Tickets closed from Gorgias statistics. The current month is partial; months whose books aren't closed may still move.
      </div>
      {err && <div style={{ fontSize: 12.5, color: "#e05a47", marginBottom: 10 }}>{err}</div>}
      {!d ? <div style={{ fontSize: 13, color: T.text3 }}>{busy ? "Loading QuickBooks and Gorgias… the first load fetches every month from Gorgias and takes about a minute." : ""}</div> : <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 10, marginBottom: 14 }}>
          <div style={card}><div style={{ fontSize: 11, color: T.text3, textTransform: "uppercase", fontWeight: 650 }}>Cost per ticket, last 3 months</div><div style={{ fontSize: 22, fontWeight: 750 }}>{money(cpt3, 2)}</div><div style={{ fontSize: 11.5, color: T.text3 }}>{last3.length ? `${label(last3[0].month)} to ${label(last3[last3.length - 1].month)}` : "no complete months"}</div></div>
          <div style={card}><div style={{ fontSize: 11, color: T.text3, textTransform: "uppercase", fontWeight: 650 }}>Tickets closed a month</div><div style={{ fontSize: 22, fontWeight: 750 }}>{int(Math.round(avg(last3, "tickets_closed") || 0) || null)}</div><div style={{ fontSize: 11.5, color: T.text3 }}>average, last 3 months</div></div>
          <div style={card}><div style={{ fontSize: 11, color: T.text3, textTransform: "uppercase", fontWeight: 650 }}>Salaries a month</div><div style={{ fontSize: 22, fontWeight: 750 }}>{money(avg(last3, "salaries"))}</div><div style={{ fontSize: 11.5, color: T.text3 }}>average, last 3 months</div></div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <svg viewBox={`0 0 ${W} ${H + 24}`} style={{ width: "100%", minWidth: 480, height: "auto" }} role="img" aria-label="Tickets closed (bars) and cost per ticket (line) by month">
            {rows.map((r, i) => { const h = r.tickets_closed ? ((H - pad) * r.tickets_closed) / maxT : 0; return <rect key={r.month} x={pad + i * bw + bw * 0.2} y={H - h} width={bw * 0.6} height={h} rx={3} fill={T.accent} opacity={r.partial ? 0.25 : 0.35}><title>{`${label(r.month)}: ${int(r.tickets_closed)} tickets closed`}</title></rect>; })}
            <polyline fill="none" stroke={T.accent} strokeWidth={2} points={rows.map((r, i) => r.cost_per_ticket == null ? null : `${pad + i * bw + bw / 2},${H - ((H - pad) * r.cost_per_ticket) / maxC}`).filter(Boolean).join(" ")} />
            {rows.map((r, i) => r.cost_per_ticket == null ? null : <g key={"p" + r.month}><circle cx={pad + i * bw + bw / 2} cy={H - ((H - pad) * r.cost_per_ticket) / maxC} r={4} fill={T.accent}><title>{`${label(r.month)}: ${money(r.cost_per_ticket, 2)} per ticket`}</title></circle>
              <text x={pad + i * bw + bw / 2} y={H - ((H - pad) * r.cost_per_ticket) / maxC - 8} textAnchor="middle" fontSize={10.5} fill={T.text2 || T.text}>{money(r.cost_per_ticket, 2)}</text></g>)}
            {rows.map((r, i) => <text key={"l" + r.month} x={pad + i * bw + bw / 2} y={H + 16} textAnchor="middle" fontSize={10.5} fill={T.text3}>{label(r.month)}{r.partial ? "*" : ""}</text>)}
          </svg>
        </div>
        <div style={{ fontSize: 11.5, color: T.text3, margin: "2px 0 10px" }}>Line: cost per ticket. Bars: tickets closed. * month to date.</div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5, fontVariantNumeric: "tabular-nums" }}>
            <thead><tr style={{ color: T.text3, textAlign: "right" }}><th style={{ textAlign: "left", padding: "6px 8px" }}>Month</th><th style={{ padding: "6px 8px" }}>Salaries</th><th style={{ padding: "6px 8px" }}>Tickets closed</th><th style={{ padding: "6px 8px" }}>Cost per ticket</th></tr></thead>
            <tbody>{rows.slice().reverse().map((r) => <tr key={r.month} style={{ borderTop: `1px solid ${T.border}`, textAlign: "right", color: r.partial ? T.text3 : T.text }}>
              <td style={{ textAlign: "left", padding: "6px 8px" }}>{label(r.month)}{r.partial ? " (to date)" : ""}</td><td style={{ padding: "6px 8px" }}>{money(r.salaries)}</td><td style={{ padding: "6px 8px" }}>{int(r.tickets_closed)}</td><td style={{ padding: "6px 8px", fontWeight: 650 }}>{money(r.cost_per_ticket, 2)}</td></tr>)}</tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
