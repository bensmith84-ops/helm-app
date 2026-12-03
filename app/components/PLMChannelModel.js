"use client";
// Channel margins on the Pricing & Margin tab: contribution margin for each offer
// in each channel, before and after CAC. Assumptions sit in a panel on the left;
// on the right, a by-order-size overview of every channel and the full breakdown
// of the selected one. Saved with the pricing model (cost_scenarios.channels).
import { useState } from "react";
import { Icon } from "./work/ui";
import * as CM from "../lib/channelModel";

const money = (v, d = 2) => (v == null || !isFinite(v) ? "—" : (v < 0 ? "−$" : "$") + Math.abs(Number(v)).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v) => (v == null || !isFinite(v) ? "—" : Number(v).toFixed(1) + "%");
const clean = (v) => v.replace(/[^0-9.\-]/g, "");
const TONE_TXT = { good: "Meets goal", near: "Within 5 pts", low: "Below goal" };

// Overview rows: [channel, label, offer keys by column 1-4]
const GRID = [
  ["d2c", "D2C · one-time", ["1", "2", "3", "4"]],
  ["sub_first", "Subscription · first order", ["1", "2", "3", "4"]],
  ["sub_rebill", "Subscription · rebill", ["1", "2", "3", "4"]],
  ["tiktok", "TikTok Shop", ["1", "2", "3", "4"]],
  ["amazon", "Amazon · one-time", ["onetime"]],
  ["amazon", "Amazon · Subscribe & Save", ["sns"]],
  ["retail", "Retail", ["1"]],
];
const TAB = { d2c: "D2C one-time", sub_first: "Sub first order", sub_rebill: "Sub rebill", amazon: "Amazon", tiktok: "TikTok Shop", retail: "Retail" };
// Price split segments (share of revenue)
const SPLIT = [["cogs", "COGS", "var(--cm-c1)"], ["freight", "Freight", "var(--cm-c2)"], ["handling", "Handling", "var(--cm-c3)"], ["fees", "Fees", "var(--cm-c4)"], ["cac", "CAC", "var(--cm-c5)"]];

function Num({ value, onChange, placeholder, unit = "$", label, wide }) {
  return <span className={"cm-num" + (wide ? " wide" : "") + (unit === "" ? " bare" : "")}>
    {unit === "$" && <i>$</i>}
    <input inputMode="decimal" aria-label={label} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(clean(e.target.value))} />
    {unit === "%" && <i className="r">%</i>}
  </span>;
}
const Field = ({ label, hint, children }) => <label className="cm-f"><span>{label}{hint && <small>{hint}</small>}</span>{children}</label>;

export default function ChannelModel({ value, onChange, base, unitLabel = "unit", onEditUnitCost }) {
  const m = value || {};
  const [chKey, setChKey] = useState("d2c");
  const set = (patch) => onChange({ ...m, ...patch });
  const setIn = (k, sub, v) => onChange({ ...m, [k]: { ...(m[k] || {}), [sub]: v } });
  const setCh = (ch, f, v) => onChange({ ...m, ch: { ...(m.ch || {}), [ch]: { ...((m.ch || {})[ch] || {}), [f]: v } } });
  const setPrice = (ch, o, v) => onChange({ ...m, prices: { ...(m.prices || {}), [ch]: { ...((m.prices || {})[ch] || {}), [o]: v } } });
  const addonIn = (k) => m.addon_in?.[k] ?? CM.DEFAULTS.addon_in[k];
  const chv = (k, f) => { const v = m.ch?.[k]?.[f]; return v === undefined ? (CM.DEFAULTS.ch[k]?.[f] ?? "") : v; };
  const msrp = m.msrp !== undefined && m.msrp !== "" ? Number(m.msrp) : base.msrp;
  const tables = Object.fromEntries(CM.CHANNELS.map((c) => [c.key, CM.table(m, c.key, base)]));
  const headline = (r, c) => (c.noCac ? r.cm_pct : r.cm_after_pct);
  const U = unitLabel; const Us = unitLabel + "s";
  const ch = CM.CHANNELS.find((c) => c.key === chKey);
  const rows = tables[chKey];
  const retail = chKey === "retail"; const amz = chKey === "amazon";
  const goalLo = chv(chKey, "goal_lo"), goalHi = chv(chKey, "goal_hi");
  const noCosts = !(m.unit_cogs || base.unit_cogs);

  return <div className="cmx">
    {/* ── Assumptions ── */}
    <aside className="cmx-side">
      <div className="cmx-panel">
        <div className="cmx-ph"><Icon name="gear" size={15} />Assumptions</div>

        <section>
          <h4>Product</h4>
          <Field label={`Landed COGS per ${U}`} hint={m.unit_cogs ? null : base.unit_cogs ? `From unit cost: ${money(base.unit_cogs)}` : "No unit cost yet"}><Num label="Landed COGS" value={m.unit_cogs} placeholder={base.unit_cogs ? base.unit_cogs.toFixed(2) : "0.00"} onChange={(v) => set({ unit_cogs: v })} /></Field>
          <Field label={`MSRP, 1 ${U}`} hint={m.msrp ? null : base.msrp ? "From the base price" : null}><Num label="MSRP" value={m.msrp} placeholder={base.msrp ? base.msrp.toFixed(2) : "0.00"} onChange={(v) => set({ msrp: v })} /></Field>
          <div className="cm-lbl">Per-order add-on <small>e.g. a dosage cup, once per order</small></div>
          <div className="cm-addon">
            <input className="cm-txt" aria-label="Add-on name" value={m.addon_label ?? ""} placeholder="Name" onChange={(e) => set({ addon_label: e.target.value })} />
            <Num label="Add-on cost" value={m.addon_cost} placeholder="0.00" onChange={(v) => set({ addon_cost: v })} />
          </div>
          {Number(m.addon_cost) > 0 && <div className="cm-pills" role="group" aria-label="Channels that include the add-on">{CM.CHANNELS.map((c) => <button key={c.key} type="button" className={addonIn(c.key) ? "on" : ""} aria-pressed={addonIn(c.key)} onClick={() => setIn("addon_in", c.key, !addonIn(c.key))}>{addonIn(c.key) && <Icon name="check" size={11} />}{c.short}</button>)}</div>}
        </section>

        <section>
          <h4>D2C &amp; TikTok fulfilment <span>$ per order</span></h4>
          <div className="cm-ful">
            <b className="l">{Us}</b>{CM.PACKS.map((p) => <b key={p}>{p}</b>)}
            <span>Freight</span>{CM.PACKS.map((p) => <Num key={p} unit="" label={`Freight, ${p}`} value={m.freight?.[p]} placeholder="0.00" onChange={(v) => setIn("freight", p, v)} />)}
            <span>Handling</span>{CM.PACKS.map((p) => <Num key={p} unit="" label={`Handling, ${p}`} value={m.handling?.[p]} placeholder="0.00" onChange={(v) => setIn("handling", p, v)} />)}
          </div>
        </section>

        <section className="cm-chset">
          <h4>{ch.short} <span>channel settings</span></h4>
          <Field label="Fees" hint={ch.feeLabel.replace(/^[^(]*\(|\)$/g, "")}><Num unit="%" label="Fees" value={chv(chKey, "fee_pct")} placeholder="0" onChange={(v) => setCh(chKey, "fee_pct", v)} /></Field>
          {amz && <><Field label={`FBA fee per ${U}`}><Num label="FBA fee" value={chv("amazon", "fba")} placeholder="0.00" onChange={(v) => setCh("amazon", "fba", v)} /></Field>
            <Field label={`Inbound freight per ${U}`}><Num label="Inbound freight" value={chv("amazon", "inbound")} placeholder="0.00" onChange={(v) => setCh("amazon", "inbound", v)} /></Field></>}
          {retail && <><Field label="Retailer margin" hint="Wholesale = shelf × (1 − margin)"><Num unit="%" label="Retailer margin" value={chv("retail", "retailer_margin_pct")} placeholder="0" onChange={(v) => setCh("retail", "retailer_margin_pct", v)} /></Field>
            <Field label="Shipping" hint="% of wholesale"><Num unit="%" label="Shipping" value={chv("retail", "ship_pct")} placeholder="0" onChange={(v) => setCh("retail", "ship_pct", v)} /></Field>
            <Field label={`Handling per ${U}`}><Num label="Handling" value={chv("retail", "handling")} placeholder="0.00" onChange={(v) => setCh("retail", "handling", v)} /></Field></>}
          {!ch.noCac && <Field label="CAC per order"><Num label="CAC" value={chv(chKey, "cac")} placeholder="0.00" onChange={(v) => setCh(chKey, "cac", v)} /></Field>}
          <Field label="CM goal" hint={ch.noCac ? "CM %" : "CM % after CAC"}><span className="cm-range"><Num unit="%" label="Goal low" value={goalLo} placeholder="0" onChange={(v) => setCh(chKey, "goal_lo", v)} /><em>to</em><Num unit="%" label="Goal high" value={goalHi} placeholder="0" onChange={(v) => setCh(chKey, "goal_hi", v)} /></span></Field>
          <p className="cm-hint">Switch channels in the breakdown to edit theirs.</p>
        </section>
      </div>
    </aside>

    {/* ── Results ── */}
    <div className="cmx-main">
      <div className="pv-card cm-ov">
        <div className="cm-ov-h">
          <div><h3>Channel margins</h3><p>CM % after CAC for each offer, by order size. Channels without CAC show CM %. Pick a row for its breakdown.</p></div>
          <div className="cm-legend" aria-hidden="true"><span className="good" />Meets goal<span className="near" />Within 5 pts<span className="low" />Below</div>
        </div>
        {noCosts && <div className="cm-empty"><Icon name="info" size={14} />Add a landed COGS per {U} on the left{onEditUnitCost ? <> or <button type="button" onClick={onEditUnitCost}>build it in Unit cost</button></> : null} to see real margins.</div>}
        <div className="cm-scroll"><table className="cm-grid">
          <thead><tr><th>Channel</th>{CM.PACKS.map((p) => <th key={p} className="r">{p} {p > 1 ? Us : U}</th>)}<th className="r">Goal</th></tr></thead>
          <tbody>{GRID.map(([k, label, keys]) => { const c = CM.CHANNELS.find((x) => x.key === k);
            return <tr key={label} className={k === chKey ? "sel" : ""} onClick={() => setChKey(k)}>
              <th scope="row"><button type="button" onClick={() => setChKey(k)}>{label}</button></th>
              {CM.PACKS.map((p, i) => { const key = keys[i]; if (!key) return <td key={p} className="r na">·</td>;
                const r = tables[k].find((x) => x.key === key); const v = headline(r, c); const t = CM.goalTone(m, k, v);
                return <td key={p} className="r"><span className={"cm-cell " + (t || "")} title={`${label}, ${r.label}: ${pct(v)}${c.noCac ? "" : ` after CAC (${pct(r.cm_pct)} before)`}${t ? " · " + TONE_TXT[t] : ""}`}>{pct(v)}</span></td>; })}
              <td className="r goal">{chv(k, "goal_lo") ? `${chv(k, "goal_lo")}–${chv(k, "goal_hi") || chv(k, "goal_lo")}%` : "—"}</td>
            </tr>; })}</tbody>
        </table></div>
      </div>

      <div className="pv-card cm-det">
        <div className="cm-tabs" role="tablist">{CM.CHANNELS.map((c) => <button key={c.key} role="tab" aria-selected={c.key === chKey} className={c.key === chKey ? "on" : ""} onClick={() => setChKey(c.key)}>{TAB[c.key]}</button>)}</div>
        <div className="cm-det-h">
          <div><h3>{ch.label.replace(/ \(.*\)$/, "")}</h3><p>{retail ? `Shelf price in blue; we earn wholesale at ${chv("retail", "retailer_margin_pct") || 0}% retailer margin. CM % is of wholesale.` : amz ? "List prices in blue. FBA, inbound and referral + TACoS come out of the price; no CAC." : chKey === "sub_rebill" ? `Rebill prices in blue. No CAC${Number(m.addon_cost) > 0 && !addonIn("sub_rebill") ? ` and no ${m.addon_label || "add-on"}` : ""}.` : `Offer prices in blue; blank cells use ${chKey === "d2c" ? "MSRP" : "15% off MSRP"}.`}</p></div>
          <div className="cm-goalchip">Goal <b>{goalLo ? `${goalLo}–${goalHi || goalLo}%` : "not set"}</b></div>
        </div>
        <div className="cm-scroll"><table className="cm-tbl">
          <thead>
            <tr className="grp"><th /><th className="r">Price</th><th colSpan={5} className="c">Cost per order</th><th colSpan={ch.noCac ? 2 : 4} className="c">Contribution margin</th><th /></tr>
            <tr><th>Offer</th><th className="r">{retail ? "Shelf" : amz ? "List" : "Offer"}</th><th className="r">COGS</th><th className="r">{amz ? "FBA" : retail ? "Shipping" : "Freight"}</th><th className="r">{amz ? "Inbound" : "Handling"}</th><th className="r">{amz ? "Referral" : retail ? "Impact" : chKey === "tiktok" ? "Commission" : "Fees"}</th><th className="r tot">Total</th>
              <th className="r">CM</th><th className="r">CM %</th>{!ch.noCac && <><th className="r">CAC</th><th className="r">After CAC</th></>}<th className="split-h">Where each dollar goes</th></tr>
          </thead>
          <tbody>{rows.map((r) => { const v = headline(r, ch); const t = CM.goalTone(m, chKey, v); const rev = r.revenue || 0;
            const segs = SPLIT.map(([k, l, col]) => [l, Math.max(0, k === "cac" ? r.cac || 0 : r[k]) / (rev || 1) * 100, col, k === "cac" ? r.cac || 0 : r[k]]);
            const left = Math.max(0, 100 - segs.reduce((s, x) => s + x[1], 0));
            return <tr key={r.key}>
              <td><div className="cm-off">{r.label}</div><div className="cm-sub">{retail ? `Wholesale ${money(r.wholesale)}` : `${r.discount ? pct(r.discount) + " off " + money(r.msrp) : "MSRP " + money(r.msrp)} · ${money(r.per_unit)}/${U}`}</div></td>
              <td className="r"><span className="cm-price"><Num label={`${r.label} price`} value={m.prices?.[chKey]?.[r.key]} placeholder={CM.defaultPrice(m, chKey, CM.offers(chKey).find((o) => o.key === r.key), msrp || 0).toFixed(2)} onChange={(v) => setPrice(chKey, r.key, v)} /></span></td>
              <td className="r">{money(r.cogs)}</td><td className="r">{money(r.freight)}</td><td className="r">{money(r.handling)}</td><td className="r">{money(r.fees)}</td><td className="r tot">{money(r.total)}</td>
              <td className="r">{money(r.cm)}</td>
              {ch.noCac ? <td className="r"><span className={"cm-cell " + (t || "")}>{pct(r.cm_pct)}</span></td> : <><td className="r sub">{pct(r.cm_pct)}</td><td className="r">{money(r.cac)}</td><td className="r"><span className={"cm-cell " + (t || "")}>{pct(r.cm_after_pct)}</span><div className="cm-sub">{money(r.cm_after)}</div></td></>}
              <td className="split"><div className="cm-bar" title={[...segs.filter((s) => s[3]).map(([l, w, , a]) => `${l} ${money(a)} (${w.toFixed(0)}%)`), `Margin ${pct(v)}`].join(" · ")}>{segs.map(([l, w, col]) => w > 0 && <i key={l} style={{ width: Math.min(w, 100) + "%", background: col }} />)}<i className="cm" style={{ width: left + "%" }} /></div></td>
            </tr>; })}</tbody>
        </table></div>
        <div className="cm-key">{SPLIT.filter(([k]) => !(k === "cac" && ch.noCac)).map(([, l, col]) => <span key={l}><i style={{ background: col }} />{l}</span>)}<span><i className="cm" />Margin</span></div>
        <p className="cm-foot">COGS = {Us} × landed COGS{Number(m.addon_cost) > 0 ? ` + one ${m.addon_label || "add-on"} per order where included` : ""}. Fees are a % of the price paid{retail ? "; impact is a % of the shelf price" : ""}.</p>
      </div>
    </div>
  </div>;
}

export const CM_CSS = `
.cmx{--cm-c1:#64748b;--cm-c2:#94a3b8;--cm-c3:#cbd5e1;--cm-c4:#a5b4fc;--cm-c5:#f0abfc;display:grid;grid-template-columns:310px minmax(0,1fr);gap:18px;align-items:start}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .cmx{--cm-c1:#94a3b8;--cm-c2:#64748b;--cm-c3:#475569;--cm-c4:#6366f1;--cm-c5:#c026d3}}
:root[data-theme="dark"] .cmx{--cm-c1:#94a3b8;--cm-c2:#64748b;--cm-c3:#475569;--cm-c4:#6366f1;--cm-c5:#c026d3}
.cmx-side{position:sticky;top:16px;min-width:0}
.cmx-panel{background:var(--surface);border:1px solid var(--line);border-radius:16px;overflow:hidden}
.cmx-ph{display:flex;align-items:center;gap:8px;padding:14px 16px;font-weight:700;font-size:14px;border-bottom:1px solid var(--line);color:var(--ink)}
.cmx-panel section{padding:14px 16px;border-bottom:1px solid var(--line)}
.cmx-panel section:last-child{border-bottom:none}
.cmx-panel h4{margin:0 0 10px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink3);font-weight:700}
.cmx-panel h4 span{text-transform:none;letter-spacing:0;font-weight:500}
.cm-chset{background:var(--sunken)}
.cm-f{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:38px;font-size:13px;color:var(--ink2)}
.cm-f>span:first-child{min-width:0}
.cm-f small{display:block;font-size:11px;color:var(--ink3);margin-top:1px}
.cm-num{position:relative;display:inline-flex;align-items:center;flex:none;width:92px}
.cm-num input{height:32px;width:100%;border:1px solid var(--line2);border-radius:8px;padding:0 9px 0 20px;font:500 13px var(--sans);color:var(--ink);background:var(--surface);text-align:right;font-variant-numeric:tabular-nums;box-sizing:border-box;transition:border-color .12s,box-shadow .12s}
.cm-num input:hover{border-color:var(--ink4)}
.cm-num input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.cm-num input::placeholder{color:var(--ink4)}
.cm-num i{position:absolute;left:8px;font-style:normal;color:var(--ink3);font-size:12px;pointer-events:none}
.cm-num i.r{left:auto;right:8px}
.cm-num:has(i.r) input{padding:0 22px 0 9px}
.cm-range{display:inline-flex;align-items:center;gap:6px}.cm-range .cm-num{width:62px}.cm-range em{font-style:normal;color:var(--ink3);font-size:12px}
.cm-addon{display:flex;gap:8px;margin-top:6px}
.cm-txt{height:32px;border:1px solid var(--line2);border-radius:8px;padding:0 10px;font:13px var(--sans);color:var(--ink);background:var(--surface);min-width:0;flex:1}
.cm-txt:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.cm-pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.cm-pills button{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 10px;border-radius:13px;border:1px solid var(--line2);background:var(--surface);font:500 12px var(--sans);color:var(--ink3);cursor:pointer}
.cm-pills button.on{background:var(--accent-soft);border-color:transparent;color:var(--accent-ink)}
.cm-ful{display:grid;grid-template-columns:62px repeat(4,minmax(0,1fr));gap:6px;align-items:center;font-size:12.5px;color:var(--ink2)}
.cm-ful b{font-size:11px;font-weight:600;color:var(--ink3);text-align:right;padding-right:4px}
.cm-ful .cm-num{width:100%}.cm-ful .cm-num input{font-size:12.5px}
.cm-hint{margin:8px 0 0;font-size:11.5px;color:var(--ink3)}
.cmx-main{display:flex;flex-direction:column;gap:16px;min-width:0}
.cm-ov-h,.cm-det-h{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:12px}
.cm-ov h3,.cm-det h3{margin:0;font-size:16px;font-weight:700;color:var(--ink)}
.cm-ov p,.cm-det-h p{margin:3px 0 0;font-size:12.5px;color:var(--ink3);max-width:62ch}
.cm-legend{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--ink3)}
.cm-legend span{width:10px;height:10px;border-radius:3px;margin-left:8px}
.cm-legend .good{background:var(--green-soft);box-shadow:inset 0 0 0 1px var(--green)}.cm-legend .near{background:var(--amber-soft);box-shadow:inset 0 0 0 1px var(--amber)}.cm-legend .low{background:var(--coral-soft);box-shadow:inset 0 0 0 1px var(--coral)}
.cm-empty{display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:10px;background:var(--accent-soft);color:var(--accent-ink);font-size:12.5px;margin-bottom:10px}
.cm-empty button{border:none;background:none;padding:0;font:inherit;font-weight:600;color:inherit;text-decoration:underline;cursor:pointer}
.cm-scroll{overflow-x:auto;margin:0 -4px;padding:0 4px}
.cm-grid{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;font-variant-numeric:tabular-nums}
.cm-grid th{font-size:11.5px;font-weight:600;color:var(--ink3);text-align:left;padding:6px 8px;white-space:nowrap}
.cm-grid td,.cm-grid tbody th{padding:4px 8px;border-top:1px solid var(--line)}
.cm-grid tbody tr{cursor:pointer}
.cm-grid tbody tr:hover td,.cm-grid tbody tr:hover th{background:var(--raise)}
.cm-grid tbody tr.sel th,.cm-grid tbody tr.sel td{background:var(--accent-soft)}
.cm-grid tbody tr.sel th:first-child{box-shadow:inset 3px 0 0 var(--accent)}
.cm-grid tbody th button{border:none;background:none;padding:6px 0;font:600 13px var(--sans);color:var(--ink);cursor:pointer;text-align:left;white-space:nowrap}
.cm-grid .r{text-align:right}.cm-grid .na{color:var(--ink4)}.cm-grid .goal{color:var(--ink3);font-size:12px;white-space:nowrap}
.cm-cell{display:inline-block;min-width:58px;padding:4px 8px;border-radius:7px;text-align:right;font-weight:650;color:var(--ink);background:var(--sunken)}
.cm-cell.good{background:var(--green-soft);color:var(--green)}.cm-cell.near{background:var(--amber-soft);color:var(--amber)}.cm-cell.low{background:var(--coral-soft);color:var(--coral)}
.cm-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);margin:-4px -20px 14px;padding:0 16px;overflow-x:auto;scrollbar-width:none}
.cm-tabs button{border:none;background:none;padding:10px 12px;font:600 13px var(--sans);color:var(--ink3);cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}
.cm-tabs button:hover{color:var(--ink)}.cm-tabs button.on{color:var(--accent-ink);border-bottom-color:var(--accent)}
.cm-goalchip{font-size:12px;color:var(--ink3);background:var(--sunken);border-radius:8px;padding:6px 10px;white-space:nowrap}.cm-goalchip b{color:var(--ink);margin-left:4px}
.cm-tbl{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
.cm-tbl th{font-size:11.5px;font-weight:600;color:var(--ink3);text-align:left;padding:6px 8px;white-space:nowrap;border-bottom:1px solid var(--line)}
.cm-tbl tr.grp th{border-bottom:none;padding-bottom:0;font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink4)}
.cm-tbl tr.grp th.c{text-align:center;box-shadow:inset 0 -1px 0 var(--line2)}
.cm-tbl td{padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:middle;color:var(--ink2);white-space:nowrap}
.cm-tbl tbody tr:last-child td{border-bottom:none}
.cm-tbl .r{text-align:right}.cm-tbl .tot{font-weight:600;color:var(--ink)}.cm-tbl td.sub{color:var(--ink3)}
.cm-off{font-weight:600;color:var(--ink)}
.cm-sub{font-size:11.5px;color:var(--ink3);margin-top:2px}
.cm-price .cm-num{width:96px}
.cm-price .cm-num input{background:var(--accent-soft);border-color:transparent;color:var(--accent-ink);font-weight:650}
.cm-price .cm-num input::placeholder{color:var(--accent-ink);opacity:.6;font-weight:500}
.cm-price .cm-num i{color:var(--accent-ink);opacity:.7}
.split-h{width:150px}.cm-tbl td.split{width:150px;min-width:120px}
.cm-bar{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--sunken);gap:2px}
.cm-bar i{display:block;height:100%}
.cm-bar i.cm,.cm-key i.cm{background:var(--green)}
.cm-key{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:12px;font-size:11.5px;color:var(--ink3)}
.cm-key span{display:inline-flex;align-items:center;gap:5px}.cm-key i{width:10px;height:10px;border-radius:3px;display:inline-block}
.cm-foot{margin:8px 0 0;font-size:11.5px;color:var(--ink3)}
.cm-num.bare input{padding:0 7px}
.cm-ful b.l{text-align:left;font-weight:600}
.cm-lbl{font-size:13px;color:var(--ink2);margin-top:6px}.cm-lbl small{display:block;font-size:11px;color:var(--ink3)}
.cm-grid td.r{width:96px}
@container pv (max-width:1100px){.cmx{grid-template-columns:minmax(0,1fr)}.cmx-side{position:static}}
@container pv (max-width:760px){.cm-tabs{margin:-4px -14px 12px}}
`;
