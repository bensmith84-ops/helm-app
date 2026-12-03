"use client";
// Channel margins on the Pricing & Margin tab: contribution margin for each offer
// in each channel, before and after CAC, from a small set of inputs. Saved with the
// rest of the pricing model (plm_programs.cost_scenarios.channels).
import { useState } from "react";
import { Icon } from "./work/ui";
import * as CM from "../lib/channelModel";

const money = (v, d = 2) => (v == null || !isFinite(v) ? "—" : (v < 0 ? "-$" : "$") + Math.abs(Number(v)).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v) => (v == null || !isFinite(v) ? "—" : Number(v).toFixed(1) + "%");
const clean = (v) => v.replace(/[^0-9.\-]/g, "");
const TONE = { good: "var(--green)", near: "var(--amber)", low: "var(--coral)" };

function Num({ value, onChange, placeholder, unit = "$", w = 84, title }) {
  return <span className="cm-num" style={{ width: w }} title={title}>
    {unit === "$" && <i>$</i>}
    <input inputMode="decimal" value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(clean(e.target.value))} />
    {unit === "%" && <i className="r">%</i>}
  </span>;
}

export default function ChannelModel({ value, onChange, base, unitLabel = "unit" }) {
  const m = value || {};
  const [open, setOpen] = useState(!m.unit_cogs && !base.unit_cogs);
  const set = (patch) => onChange({ ...m, ...patch });
  const setIn = (k, sub, v) => onChange({ ...m, [k]: { ...(m[k] || {}), [sub]: v } });
  const setCh = (ch, f, v) => onChange({ ...m, ch: { ...(m.ch || {}), [ch]: { ...((m.ch || {})[ch] || {}), [f]: v } } });
  const setPrice = (ch, o, v) => onChange({ ...m, prices: { ...(m.prices || {}), [ch]: { ...((m.prices || {})[ch] || {}), [o]: v } } });
  const addonIn = (k) => m.addon_in?.[k] ?? CM.DEFAULTS.addon_in[k];
  const chv = (k, f) => { const v = m.ch?.[k]?.[f]; return v === undefined ? (CM.DEFAULTS.ch[k]?.[f] ?? "") : v; };
  const msrp = m.msrp !== undefined && m.msrp !== "" ? Number(m.msrp) : base.msrp;
  const tables = Object.fromEntries(CM.CHANNELS.map((c) => [c.key, CM.table(m, c.key, base)]));
  const U = unitLabel; const Us = unitLabel + "s"; const UsCap = Us[0].toUpperCase() + Us.slice(1);

  return <div className="pv-card cm">
    <div className="pv-h" style={{ marginBottom: 4 }}>Channel margins<span style={{ fontSize: 12, color: "var(--ink3)", fontWeight: 500 }}>contribution margin per order, before and after CAC</span></div>
    <div className="pv-sub" style={{ margin: "0 0 14px" }}>Type offer prices in the blue cells. Untyped prices start from the MSRP (subscription and TikTok at 15% off, Amazon at 15% off and S&S at 23.5% off, retail shelf at 75% of MSRP). Saved with the model above.</div>

    <div className="cm-tiles">{CM.KEY_OFFERS.map(([ch, o, label]) => { const r = tables[ch].find((x) => x.key === o); const v = r.cac == null ? r.cm_pct : r.cm_after_pct; const t = CM.goalTone(m, ch, v);
      return <div key={ch + o} className="cm-tile"><small>{label}</small><b style={{ color: t ? TONE[t] : "var(--ink)" }}>{pct(v)}</b><span>{r.cac == null ? "no CAC" : `before CAC ${pct(r.cm_pct)}`} · goal {chv(ch, "goal_lo") || "—"}%</span></div>; })}</div>

    <button className="cm-tog" onClick={() => setOpen(!open)}><Icon name={open ? "chevD" : "chevR"} size={14} />Inputs<span>COGS, freight, handling, channel fees, CAC and goals</span></button>
    {open && <div className="cm-inputs">
      <div className="cm-grp">
        <div className="hw-eyebrow">Product</div>
        <label>Landed COGS per {U}<Num value={m.unit_cogs} placeholder={base.unit_cogs ? base.unit_cogs.toFixed(2) : "0"} onChange={(v) => set({ unit_cogs: v })} /></label>
        <label>MSRP, 1 {U}<Num value={m.msrp} placeholder={base.msrp ? base.msrp.toFixed(2) : "0"} onChange={(v) => set({ msrp: v })} /></label>
        <label>Per-order add-on<input className="cm-txt" value={m.addon_label ?? ""} placeholder="e.g. dosage cup" onChange={(e) => set({ addon_label: e.target.value })} /><Num value={m.addon_cost} placeholder="0" onChange={(v) => set({ addon_cost: v })} w={72} /></label>
        <div className="cm-chk">Add-on in: {CM.CHANNELS.map((c) => <label key={c.key}><input type="checkbox" checked={addonIn(c.key)} onChange={(e) => setIn("addon_in", c.key, e.target.checked)} />{c.short}</label>)}</div>
        <div className="cm-note">Blank COGS and MSRP use the model above ({money(base.unit_cogs)} COGS, {money(base.msrp)} base price).</div>
      </div>
      <div className="cm-grp">
        <div className="hw-eyebrow">D2C and TikTok fulfilment, per order</div>
        <table className="cm-mini"><thead><tr><th>{UsCap} in order</th>{CM.PACKS.map((p) => <th key={p}>{p}</th>)}</tr></thead><tbody>
          <tr><td>Freight to customer</td>{CM.PACKS.map((p) => <td key={p}><Num value={m.freight?.[p]} placeholder="0" w={74} onChange={(v) => setIn("freight", p, v)} /></td>)}</tr>
          <tr><td>3PL handling</td>{CM.PACKS.map((p) => <td key={p}><Num value={m.handling?.[p]} placeholder="0" w={74} onChange={(v) => setIn("handling", p, v)} /></td>)}</tr>
        </tbody></table>
        <div className="hw-eyebrow" style={{ marginTop: 14 }}>Amazon and retail</div>
        <label>Amazon FBA fee per {U}<Num value={chv("amazon", "fba")} placeholder="0" onChange={(v) => setCh("amazon", "fba", v)} /></label>
        <label>Amazon inbound freight per {U}<Num value={chv("amazon", "inbound")} placeholder="0" onChange={(v) => setCh("amazon", "inbound", v)} /></label>
        <label>Retailer margin<Num unit="%" value={chv("retail", "retailer_margin_pct")} placeholder="0" onChange={(v) => setCh("retail", "retailer_margin_pct", v)} /></label>
        <label>Retail shipping (% of wholesale)<Num unit="%" value={chv("retail", "ship_pct")} placeholder="0" onChange={(v) => setCh("retail", "ship_pct", v)} /></label>
        <label>Retail handling per {U}<Num value={chv("retail", "handling")} placeholder="0" onChange={(v) => setCh("retail", "handling", v)} /></label>
      </div>
      <div className="cm-grp wide">
        <div className="hw-eyebrow">By channel</div>
        <table className="cm-mini"><thead><tr><th>Channel</th><th>Fees</th><th>CAC per order</th><th>CM goal</th></tr></thead><tbody>
          {CM.CHANNELS.map((c) => <tr key={c.key}><td>{c.short}<small>{c.feeLabel}</small></td>
            <td><Num unit="%" value={chv(c.key, "fee_pct")} placeholder="0" w={74} onChange={(v) => setCh(c.key, "fee_pct", v)} /></td>
            <td>{c.noCac ? <span style={{ color: "var(--ink4)" }}>none</span> : <Num value={chv(c.key, "cac")} placeholder="0" w={74} onChange={(v) => setCh(c.key, "cac", v)} />}</td>
            <td><span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><Num unit="%" value={chv(c.key, "goal_lo")} placeholder="0" w={62} onChange={(v) => setCh(c.key, "goal_lo", v)} />to<Num unit="%" value={chv(c.key, "goal_hi")} placeholder="0" w={62} onChange={(v) => setCh(c.key, "goal_hi", v)} /></span></td></tr>)}
        </tbody></table>
      </div>
    </div>}

    {CM.CHANNELS.map((c) => { const rows = tables[c.key]; const retail = c.key === "retail"; const amz = c.key === "amazon";
      return <div key={c.key} className="cm-sec">
        <div className="cm-sec-h">{c.label}{c.key === "sub_rebill" && !addonIn("sub_rebill") && m.addon_cost ? <span> · no {m.addon_label || "add-on"}</span> : null}</div>
        <div style={{ overflowX: "auto" }}><table className="pv-tbl cm-tbl">
          <thead><tr><th>Offer</th><th className="r">{UsCap}</th><th className="r">{retail ? "Retail price" : "MSRP"}</th><th className="r">{retail ? "Shelf price" : amz ? "List price" : "Offer price"}</th>
            <th className="r">{retail ? "Wholesale" : "Discount"}</th><th className="r">{retail ? "Wholesale / " + U : "Price / " + U}</th><th className="r">COGS</th>
            <th className="r">{amz ? "FBA fee" : retail ? "Shipping" : "Freight"}</th><th className="r">{amz ? "Inbound" : "Handling"}</th><th className="r">{amz ? "Referral + TACoS" : retail ? "Impact" : c.key === "tiktok" ? "Commission" : "Fees"}</th>
            <th className="r">Total cost</th><th className="r">CM $</th><th className="r">CM %{retail ? " (wholesale)" : ""}</th>{!c.noCac && <><th className="r">CAC</th><th className="r">CM $ after CAC</th><th className="r">CM % after CAC</th></>}</tr></thead>
          <tbody>{rows.map((r) => { const t = CM.goalTone(m, c.key, c.noCac ? r.cm_pct : r.cm_after_pct);
            return <tr key={r.key}><td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{r.label}</td><td className="r">{r.units}</td><td className="r">{money(retail ? msrp * CM.DEFAULTS.retailFactor : r.msrp)}</td>
              <td className="r"><span className="cm-price"><Num value={m.prices?.[c.key]?.[r.key]} placeholder={CM.defaultPrice(m, c.key, CM.offers(c.key).find((o) => o.key === r.key), msrp || 0).toFixed(2)} onChange={(v) => setPrice(c.key, r.key, v)} w={88} /></span></td>
              <td className="r">{retail ? money(r.wholesale) : pct(r.discount)}</td><td className="r">{money(r.per_unit)}</td><td className="r">{money(r.cogs)}</td><td className="r">{money(r.freight)}</td><td className="r">{money(r.handling)}</td><td className="r">{money(r.fees)}</td>
              <td className="r">{money(r.total)}</td><td className="r">{money(r.cm)}</td><td className="r" style={c.noCac ? { fontWeight: 700, color: t ? TONE[t] : undefined } : undefined}>{pct(r.cm_pct)}</td>
              {!c.noCac && <><td className="r">{money(r.cac)}</td><td className="r">{money(r.cm_after)}</td><td className="r" style={{ fontWeight: 700, color: t ? TONE[t] : undefined }}>{pct(r.cm_after_pct)}</td></>}
            </tr>; })}</tbody>
        </table></div>
      </div>; })}
    <div className="cm-note" style={{ marginTop: 10 }}>COGS = {Us} × landed COGS per {U}{m.addon_cost ? ` + one ${m.addon_label || "add-on"} per order where ticked` : ""}. Fees are a % of the price paid (retail impact is a % of the shelf price). Retail CM % is of the wholesale price. Colours compare with each channel's low-end goal: green meets it, amber is within 5 points, red is further below.</div>
  </div>;
}

export const CM_CSS = `
.cm-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.cm-tile{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--surface)}
.cm-tile small{display:block;font-size:11.5px;color:var(--ink3);font-weight:600}
.cm-tile b{display:block;font-size:22px;font-weight:750;margin:2px 0;font-variant-numeric:tabular-nums}
.cm-tile span{font-size:11px;color:var(--ink3)}
.cm-tog{display:flex;align-items:center;gap:6px;border:none;background:var(--sunken);border-radius:10px;padding:8px 12px;font:600 13px var(--sans);color:var(--ink);cursor:pointer;width:100%;text-align:left}
.cm-tog span{font-weight:400;color:var(--ink3);font-size:12px;margin-left:6px}
.cm-inputs{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:18px;padding:14px 4px 6px}
.cm-grp>label{display:flex;align-items:center;gap:8px;padding:4px 0;font-size:13px;color:var(--ink2)}
.cm-grp>label>.cm-num:last-child{margin-left:auto}
.cm-grp .hw-eyebrow{margin-bottom:6px}
.cm-num{position:relative;display:inline-flex;align-items:center;flex:none}
.cm-num input{height:30px;width:100%;border:1px solid var(--line2);border-radius:8px;padding:0 8px 0 18px;font:13px var(--sans);color:var(--ink);background:var(--surface);text-align:right;font-variant-numeric:tabular-nums;box-sizing:border-box}
.cm-num i{position:absolute;left:7px;font-style:normal;color:var(--ink3);font-size:12px;pointer-events:none}
.cm-num i.r{left:auto;right:7px}
.cm-num:has(i.r) input{padding:0 20px 0 8px}
.cm-txt{height:30px;border:1px solid var(--line2);border-radius:8px;padding:0 8px;font:13px var(--sans);color:var(--ink);background:var(--surface);min-width:0;flex:1}
.cm-chk{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;color:var(--ink3);padding:4px 0}
.cm-chk label{display:inline-flex;align-items:center;gap:4px;color:var(--ink2)}
.cm-note{font-size:11.5px;color:var(--ink3);line-height:1.5}
.cm-mini{border-collapse:collapse;font-size:12.5px}
.cm-mini th{font-size:11px;color:var(--ink3);font-weight:600;text-align:left;padding:4px 6px 4px 0}
.cm-mini td{padding:3px 6px 3px 0;color:var(--ink2)}
.cm-mini td small{display:block;font-size:10.5px;color:var(--ink3)}
.cm-sec{margin-top:18px}
.cm-sec-h{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--ink2);padding:8px 10px;background:var(--sunken);border-radius:8px}
.cm-sec-h span{text-transform:none;font-weight:500;color:var(--ink3);letter-spacing:0}
.cm-tbl td,.cm-tbl th{padding:6px 8px}
.cm-price .cm-num input{background:var(--accent-soft);border-color:transparent;color:var(--accent-ink);font-weight:600}
.cm-price .cm-num input::placeholder{color:var(--accent-ink);opacity:.55;font-weight:500}
`;
