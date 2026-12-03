// Channel margin model for a PLM program: contribution margin per offer in each
// sales channel (D2C one-time, subscription first order and rebill, Amazon,
// TikTok Shop, retail), before and after CAC. Pure maths so it can be tested.
//
// Inputs (all optional; blanks count as 0 unless a default is given):
//   unit_cogs        landed cost per unit (defaults to the program's COGS)
//   msrp             one-time price for 1 unit (defaults to the program's base price)
//   addon_cost       per-order extra (e.g. a dosage cup), once per order
//   addon_in         { d2c, sub_first, sub_rebill, amazon, tiktok, retail } booleans
//   freight[n]       freight to customer for an order of n units (1-4)
//   handling[n]      3PL pick/pack for an order of n units (1-4)
//   ch[channel]      { fee_pct, cac, goal_lo, goal_hi } and channel extras:
//                    amazon { fba, inbound }, retail { retailer_margin_pct, ship_pct, handling }
//   prices[channel][offer]  typed offer prices; untyped ones use the defaults below

export const PACKS = [1, 2, 3, 4];
export const CHANNELS = [
  { key: "d2c", label: "D2C · one-time", short: "D2C", feeLabel: "Payment fees (% of price)" },
  { key: "sub_first", label: "D2C · subscription, first order", short: "Sub 1st order", feeLabel: "Payment fees (% of price)", sameAs: "d2c" },
  { key: "sub_rebill", label: "D2C · subscription, rebill (no CAC)", short: "Sub rebill", feeLabel: "Payment fees (% of price)", sameAs: "d2c", noCac: true },
  { key: "amazon", label: "Amazon (TACoS in the fees, no CAC)", short: "Amazon", feeLabel: "Referral + TACoS (% of price)", noCac: true },
  { key: "tiktok", label: "TikTok Shop", short: "TikTok Shop", feeLabel: "Commission + impact (% of price)" },
  { key: "retail", label: "Retail", short: "Retail", feeLabel: "Impact / trade (% of retail)", noCac: true },
];

// Starting points taken from the liquid laundry channel model; every one is editable.
export const DEFAULTS = {
  addon_in: { d2c: true, sub_first: true, sub_rebill: false, amazon: true, tiktok: true, retail: true },
  ch: {
    d2c: { fee_pct: 5, cac: "", goal_lo: 60, goal_hi: 65 },
    sub_first: { fee_pct: 5, cac: "", goal_lo: 60, goal_hi: 65 },
    sub_rebill: { fee_pct: 5, goal_lo: 60, goal_hi: 65 },
    amazon: { fee_pct: 16, fba: "", inbound: "", goal_lo: 30, goal_hi: 40 },
    tiktok: { fee_pct: 7, cac: "", goal_lo: 30, goal_hi: 40 },
    retail: { fee_pct: 1, retailer_margin_pct: 35, ship_pct: 7, handling: "", goal_lo: 55, goal_hi: 60 },
  },
  // default offer price = msrp x units x factor
  priceFactor: { d2c: 1, sub_first: 0.85, sub_rebill: 0.85, tiktok: 0.85 },
  amazon: { onetime: 0.85, sns: 0.765 },
  retailFactor: 0.75,
};

const n = (v) => (v === "" || v == null || !isFinite(Number(v)) ? 0 : Number(v));
const has = (v) => v !== "" && v != null && isFinite(Number(v));
const r2 = (v) => Math.round(v * 100) / 100;

export function chInput(m, key, field) {
  const v = m?.ch?.[key]?.[field];
  return has(v) ? Number(v) : n(DEFAULTS.ch[key]?.[field]);
}

export function offers(key) {
  if (key === "amazon") return [{ key: "onetime", label: "1 unit · one-time", units: 1 }, { key: "sns", label: "1 unit · Subscribe & Save", units: 1 }];
  if (key === "retail") return [{ key: "1", label: "1 unit", units: 1 }];
  return PACKS.map((u) => ({ key: String(u), label: `${u} unit${u > 1 ? "s" : ""}`, units: u }));
}

export function defaultPrice(m, key, offer, msrp) {
  if (key === "amazon") return r2(msrp * DEFAULTS.amazon[offer.key]);
  if (key === "retail") return r2(msrp * DEFAULTS.retailFactor);
  return r2(msrp * offer.units * (DEFAULTS.priceFactor[key] ?? 1));
}

// One row of a channel table.
export function row(m, key, offer, base) {
  const msrp = has(m.msrp) ? Number(m.msrp) : n(base.msrp);
  const unitCogs = has(m.unit_cogs) ? Number(m.unit_cogs) : n(base.unit_cogs);
  const typed = m?.prices?.[key]?.[offer.key];
  const price = has(typed) ? Number(typed) : defaultPrice(m, key, offer, msrp);
  const u = offer.units; const listPrice = msrp * u;
  const addonIn = m?.addon_in?.[key] ?? DEFAULTS.addon_in[key];
  const cogs = unitCogs * u + (addonIn ? n(m.addon_cost) : 0);
  const fee = chInput(m, key, "fee_pct") / 100;
  const out = { key: offer.key, label: offer.label, units: u, msrp: listPrice, price, typed: has(typed), cogs };
  if (key === "retail") {
    const wholesale = price * (1 - chInput(m, "retail", "retailer_margin_pct") / 100);
    out.msrp = price; out.revenue = wholesale; out.wholesale = wholesale;
    out.freight = wholesale * chInput(m, "retail", "ship_pct") / 100;
    out.handling = chInput(m, "retail", "handling");
    out.fees = price * fee;
  } else if (key === "amazon") {
    out.revenue = price;
    out.freight = chInput(m, "amazon", "fba") * u;      // FBA fee
    out.handling = chInput(m, "amazon", "inbound") * u; // inbound freight
    out.fees = price * fee;
  } else {
    out.revenue = price;
    out.freight = n(m?.freight?.[u]);
    out.handling = n(m?.handling?.[u]);
    out.fees = price * fee;
  }
  out.discount = out.msrp ? (key === "retail" ? null : (out.msrp - price) / out.msrp * 100) : null;
  out.per_unit = (key === "retail" ? out.revenue : price) / u;
  out.total = out.cogs + out.freight + out.handling + out.fees;
  out.cm = out.revenue - out.total;
  out.cm_pct = out.revenue ? (out.cm / out.revenue) * 100 : null;
  const ch = CHANNELS.find((c) => c.key === key);
  out.cac = ch.noCac ? null : chInput(m, key, "cac");
  out.cm_after = out.cm - (out.cac || 0);
  out.cm_after_pct = out.revenue ? (out.cm_after / out.revenue) * 100 : null;
  return out;
}

export function table(m, key, base) { return offers(key).map((o) => row(m, key, o, base)); }

export function goalTone(m, key, v) {
  if (v == null) return null;
  const lo = chInput(m, key, "goal_lo"); if (!lo) return null;
  return v >= lo ? "good" : v >= lo - 5 ? "near" : "low";
}

// The headline offers shown as tiles.
export const KEY_OFFERS = [["d2c", "1", "D2C · 1 unit"], ["d2c", "4", "D2C · 4 units"], ["sub_first", "1", "Sub 1st order · 1"], ["sub_rebill", "1", "Sub rebill · 1"], ["amazon", "onetime", "Amazon · 1"], ["amazon", "sns", "Amazon · S&S"], ["tiktok", "1", "TikTok Shop · 1"], ["retail", "1", "Retail · 1"]];
