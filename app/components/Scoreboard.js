"use client";
import { useState, useEffect, useRef, useCallback, lazy, Suspense } from "react";
import { supabase } from "../lib/supabase";
import { invokeFunction } from "../lib/invokeFunction";
import { useAuth } from "../lib/auth";
import { T } from "../tokens";
import { useResponsive } from "../lib/responsive";
const ShopifySkuSetup = lazy(() => import("./ShopifySkuSetup"));
const ScoreboardChannels = lazy(() => import("./ScoreboardChannels"));

const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVwYmpkbW55a2hldWJ4a3VrbnVqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzIxNDI3OTcsImV4cCI6MjA4NzcxODc5N30.pvTTkiZWNDPuo-Fdzm54uy8w1mlx0AjB5jtFm3MeGq4";
const BASE = "https://upbjdmnykheubxkuknuj.supabase.co/functions/v1";
// NOTE: BASE retained for backward compat with any direct fetch usages.
// New code should use invokeFunction() which respects USE_HELM_API flag.
const HEADERS = { "Content-Type": "application/json", Authorization: `Bearer ${ANON}` };

const fmt$ = (v, compact=true) => {
  if (v == null || isNaN(v)) return "-";
  const abs = Math.abs(v), s = v < 0 ? "-" : "";
  if (compact) {
    if (abs >= 1e6) return s + "$" + (abs/1e6).toFixed(2) + "M";
    if (abs >= 1e3) return s + "$" + (abs/1e3).toFixed(1) + "K";
  }
  return s + "$" + abs.toLocaleString("en-US", {minimumFractionDigits:0,maximumFractionDigits:0});
};
const fmtN = (v) => v == null ? "-" : Number(v).toLocaleString();
const fmtPct = (v) => v == null ? "-" : (v >= 0 ? "+" : "") + Number(v).toFixed(1) + "%";

// METRIC_META: display info for all scoreboard metrics
const METRIC_META = {
  revenue:          { label:"Revenue",                  unit:"$",  group:"Finance",      color:"#22c55e" },
  comp_yago:        { label:"COMP YAGO",                unit:"%",  group:"Finance",      color:"#22c55e" },
  amazon_revenue:   { label:"Amazon Revenue",           unit:"$",  group:"Finance",      color:"#f97316" },
  net_dollars:      { label:"Net $",                    unit:"$",  group:"Finance",      color:"#22c55e" },
  ad_spend:         { label:"Ad Spend",                 unit:"$",  group:"Finance",      color:"#ef4444" },
  opex_pct_rev:     { label:"OPEX % REV",               unit:"%",  group:"Finance",      color:"#8b5cf6" },
  roas:             { label:"ROAS",                     unit:"x",  group:"Finance",      color:"#4f7fff" },
  units_shipped:    { label:"Units Shipped",            unit:"#",  group:"Operations",   color:"#4f7fff" },
  total_orders:     { label:"Total Orders",             unit:"#",  group:"Orders",       color:"#4f7fff" },
  new_orders:       { label:"New Orders",               unit:"#",  group:"Orders",       color:"#22c55e" },
  amazon_total_orders:{ label:"Amazon Total Orders",    unit:"#",  group:"Orders",       color:"#f97316" },
  dtc_new_customers:{ label:"DTC New Unique Customers", unit:"#",  group:"Customers",    color:"#22c55e" },
  amz_new_customers:{ label:"AMZ New Unique Customers", unit:"#",  group:"Customers",    color:"#f97316" },
  new_gwp_subs:     { label:"New GWP Subs",             unit:"#",  group:"Subscriptions",color:"#4f7fff" },
  gwp_cpa:          { label:"GWP CPA",                  unit:"$",  group:"Subscriptions",color:"#8b5cf6" },
  new_shopify_subs: { label:"New Shopify Subs",         unit:"#",  group:"Subscriptions",color:"#22c55e" },
  upsell_take_rate: { label:"Upsell Take Rate",         unit:"%",  group:"Subscriptions",color:"#f97316" },
  sub_rate:         { label:"Sub Rate %",               unit:"%",  group:"Subscriptions",color:"#4f7fff" },
  daily_cancels:    { label:"Daily Cancels",            unit:"#",  group:"Subscriptions",color:"#ef4444" },
  amz_net_subs:     { label:"Amz Net Daily Subs",       unit:"#",  group:"Subscriptions",color:"#f97316" },
  net_daily_subs:   { label:"Net Daily Subs",           unit:"#",  group:"Subscriptions",color:"#22c55e" },
  cpa:              { label:"CPA",                      unit:"$",  group:"Acquisition",  color:"#8b5cf6" },
  dtc_cac:          { label:"DTC CAC",                  unit:"$",  group:"Acquisition",  color:"#4f7fff" },
  x_cac:            { label:"X-CAC",                    unit:"$",  group:"Acquisition",  color:"#8b5cf6" },
  nc_aov:           { label:"NC AOV",                   unit:"$",  group:"Acquisition",  color:"#22c55e" },
  traffic:          { label:"Traffic (Sessions)",        unit:"#",  group:"Marketing",    color:"#4f7fff" },
  blended_cvr:      { label:"Blended CVR",              unit:"%",  group:"Marketing",    color:"#22c55e" },
};

// SCOREBOARD_METRICS_CATALOG
// ─────────────────────────────────────────────────────────────────────────────
// Single source of truth for every card that can appear on the scoreboard.
// Mirrored from the metric_keys emitted by the sheets-daily-sync edge function;
// when you add a new metric there, add it here too with a group + unit + color.
//
// `group` drives the category headers in the picker; `SCOREBOARD_GROUP_ORDER`
// below decides the display order of those headers (anything not listed falls
// to the end alphabetically).
//
// Units: "$" (dollars), "#" (counts), "%" (percentages), "x" (ratios).
// Money/count metrics get summed across periods; "%" / "x" are averaged.
const SCOREBOARD_GROUP_ORDER = [
  "Headline", "Revenue", "Recurring Rev", "Orders", "Subs", "Churn",
  "Ad Spend - DTC", "Ad Spend - Retail", "GWP", "Amazon", "Walmart",
  "Upsell", "Unit Economics", "OpEx & Costs", "Traffic",
];

const SCOREBOARD_METRICS_CATALOG = [
  // Headline P&L
  { key:"revenue",                     label:"Revenue",                   unit:"$", color:"#22c55e", group:"Headline" },
  { key:"net_dollars",                 label:"Net $",                     unit:"$", color:"#22c55e", group:"Headline" },
  { key:"ad_spend",                    label:"Ad Spend",                  unit:"$", color:"#f97316", group:"Headline" },
  { key:"comp_yago",                   label:"Comp YAGO",                 unit:"%", color:"#4f7fff", group:"Headline" },
  { key:"roas",                        label:"ROAS",                      unit:"x", color:"#4f7fff", group:"Headline" },
  { key:"opex_pct_rev",                label:"OpEx % Rev",                unit:"%", color:"#eab308", group:"Headline" },

  // Revenue breakouts
  { key:"shopify_revenue",             label:"Shopify Revenue",           unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"hydrogen_total_sales",        label:"Hydrogen Total Sales",      unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"hydrogen_gross_sales",        label:"Hydrogen Gross Sales",      unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"hydrogen_discounts",          label:"Hydrogen Discounts",        unit:"$", color:"#ef4444", group:"Revenue" },
  { key:"hydrogen_tax",                label:"Hydrogen Tax",              unit:"$", color:"#94a3b8", group:"Revenue" },
  { key:"hydrogen_returns",            label:"Hydrogen Returns",          unit:"$", color:"#ef4444", group:"Revenue" },
  { key:"hydrogen_voided_returns",     label:"Hydrogen Voided Returns",   unit:"$", color:"#94a3b8", group:"Revenue" },
  { key:"tryeb_total_sales",           label:"TryEB Total Sales",         unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"new_order_revenue",           label:"New Order Revenue",         unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"new_customer_revenue",        label:"New Customer Revenue",      unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"new_rev",                     label:"New Revenue",               unit:"$", color:"#22c55e", group:"Revenue" },
  { key:"sub_rev",                     label:"Subscription Revenue",      unit:"$", color:"#06b6d4", group:"Revenue" },

  // Recurring revenue
  { key:"hydrogen_recurring_rev",      label:"Hydrogen Recurring Rev",    unit:"$", color:"#06b6d4", group:"Recurring Rev" },
  { key:"hydrogen_recurring_rev_new",  label:"Hydrogen Recurring (New)",  unit:"$", color:"#06b6d4", group:"Recurring Rev" },
  { key:"tryeb_recurring_rev",         label:"TryEB Recurring Rev",       unit:"$", color:"#06b6d4", group:"Recurring Rev" },
  { key:"legacy_recurring_rev",        label:"Legacy Recurring Rev",      unit:"$", color:"#94a3b8", group:"Recurring Rev" },

  // Ad spend (DTC channels)
  { key:"meta_dtc_spend",              label:"Meta DTC Spend",            unit:"$", color:"#1877f2", group:"Ad Spend - DTC" },
  { key:"google_spend",                label:"Google Spend",              unit:"$", color:"#4285f4", group:"Ad Spend - DTC" },
  { key:"youtube_spend",               label:"YouTube Spend",             unit:"$", color:"#ef4444", group:"Ad Spend - DTC" },
  { key:"tatari_tv_spend",             label:"Tatari TV Spend",           unit:"$", color:"#8b5cf6", group:"Ad Spend - DTC" },
  { key:"microsoft_spend",             label:"Microsoft Spend",           unit:"$", color:"#00a4ef", group:"Ad Spend - DTC" },
  { key:"tiktok_spend",                label:"TikTok Spend",              unit:"$", color:"#000000", group:"Ad Spend - DTC" },
  { key:"applovin_spend",              label:"AppLovin Spend",            unit:"$", color:"#f97316", group:"Ad Spend - DTC" },
  { key:"spotify_spend",               label:"Spotify Spend",             unit:"$", color:"#1db954", group:"Ad Spend - DTC" },
  { key:"taboola_spend",               label:"Taboola Spend",             unit:"$", color:"#8b5cf6", group:"Ad Spend - DTC" },
  { key:"podcast_spend",               label:"Podcast Spend",             unit:"$", color:"#f59e0b", group:"Ad Spend - DTC" },
  { key:"agentio_spend",               label:"Agentio Spend",             unit:"$", color:"#8b5cf6", group:"Ad Spend - DTC" },
  { key:"pinterest_spend",             label:"Pinterest Spend",           unit:"$", color:"#e60023", group:"Ad Spend - DTC" },
  { key:"tv_spend",                    label:"TV Spend",                  unit:"$", color:"#8b5cf6", group:"Ad Spend - DTC" },
  { key:"meta_spend",                  label:"Meta Spend",                unit:"$", color:"#1877f2", group:"Ad Spend - DTC" },
  { key:"meta_ad_spend",               label:"Meta Ad Spend",             unit:"$", color:"#1877f2", group:"Ad Spend - DTC" },

  // Ad spend (Retail)
  { key:"meta_retail_spend",           label:"Meta Retail Spend",         unit:"$", color:"#1877f2", group:"Ad Spend - Retail" },
  { key:"google_retail_spend",         label:"Google Retail Spend",       unit:"$", color:"#4285f4", group:"Ad Spend - Retail" },
  { key:"retail_meta_spend",           label:"Retail Meta Spend",         unit:"$", color:"#1877f2", group:"Ad Spend - Retail" },
  { key:"walmart_ad_spend",            label:"Walmart Ad Spend",          unit:"$", color:"#0071dc", group:"Ad Spend - Retail" },
  { key:"wmt_ad_spend",                label:"WMT Ad Spend",              unit:"$", color:"#0071dc", group:"Ad Spend - Retail" },
  { key:"amazon_adspend",              label:"Amazon Adspend",            unit:"$", color:"#f59e0b", group:"Ad Spend - Retail" },

  // GWP funnel
  { key:"new_gwp_subs",                label:"New GWP Subs",              unit:"#", color:"#22c55e", group:"GWP" },
  { key:"gwp_cpa",                     label:"GWP CPA",                   unit:"$", color:"#f97316", group:"GWP" },
  { key:"laundry_gwp_subs",            label:"Laundry GWP Subs",          unit:"#", color:"#22c55e", group:"GWP" },
  { key:"laundry_gwp_cpa",             label:"Laundry GWP CPA",           unit:"$", color:"#f97316", group:"GWP" },
  { key:"laundry_gwp_adspend",         label:"Laundry GWP Adspend",       unit:"$", color:"#f97316", group:"GWP" },
  { key:"laundry_sub_rate",            label:"Laundry Sub Rate %",        unit:"%", color:"#8b5cf6", group:"GWP" },
  { key:"dish_gwp_subs",               label:"Dish GWP Subs",             unit:"#", color:"#22c55e", group:"GWP" },
  { key:"dish_gwp_cpa",                label:"Dish GWP CPA",              unit:"$", color:"#f97316", group:"GWP" },
  { key:"dish_gwp_spend",              label:"Dish GWP Spend",            unit:"$", color:"#f97316", group:"GWP" },
  { key:"dish_sub_rate",               label:"Dish Sub Rate %",           unit:"%", color:"#8b5cf6", group:"GWP" },

  // Orders
  { key:"total_orders",                label:"Total Orders",              unit:"#", color:"#22c55e", group:"Orders" },
  { key:"new_orders",                  label:"New Orders",                unit:"#", color:"#22c55e", group:"Orders" },
  { key:"shopify_hydrogen_orders",     label:"Shopify Hydrogen Orders",   unit:"#", color:"#22c55e", group:"Orders" },
  { key:"shopify_tryeb_orders",        label:"Shopify TryEB Orders",      unit:"#", color:"#22c55e", group:"Orders" },
  { key:"recurring_orders",            label:"Recurring Orders",          unit:"#", color:"#06b6d4", group:"Orders" },
  { key:"upsell_voided_orders",        label:"Upsell Voided Orders",      unit:"#", color:"#ef4444", group:"Orders" },
  { key:"refund_voided_orders",        label:"Refund & Voided Orders",    unit:"#", color:"#ef4444", group:"Orders" },
  { key:"draft_orders_cs",             label:"Draft Orders (CS)",         unit:"#", color:"#94a3b8", group:"Orders" },
  { key:"qa_test_orders",              label:"QA / Test Orders",          unit:"#", color:"#94a3b8", group:"Orders" },

  // Subs
  { key:"net_daily_subs",              label:"Net Daily Subs",            unit:"#", color:"#4f7fff", group:"Subs" },
  { key:"new_shopify_subs",            label:"New Shopify Subs",          unit:"#", color:"#06b6d4", group:"Subs" },
  { key:"sub_rate",                    label:"Sub Rate",                  unit:"%", color:"#8b5cf6", group:"Subs" },
  { key:"inactive_subs",               label:"Inactive Subs",             unit:"#", color:"#94a3b8", group:"Subs" },
  { key:"regular_sub_order_rate",      label:"Regular Sub Order Rate",    unit:"%", color:"#8b5cf6", group:"Subs" },
  { key:"annual_sub_order_rate",       label:"Annual Sub Order Rate",     unit:"%", color:"#8b5cf6", group:"Subs" },
  { key:"otp_order_rate",              label:"OTP Order Rate",            unit:"%", color:"#8b5cf6", group:"Subs" },
  { key:"dtc_new_customers",           label:"DTC New Customers",         unit:"#", color:"#22c55e", group:"Subs" },

  // Churn
  { key:"daily_cancels",               label:"Daily Cancels",             unit:"#", color:"#ef4444", group:"Churn" },
  { key:"tryeb_customer_cancels",      label:"TryEB Customer Cancels",    unit:"#", color:"#ef4444", group:"Churn" },
  { key:"hydrogen_customer_cancels",   label:"Hydrogen Customer Cancels", unit:"#", color:"#ef4444", group:"Churn" },
  { key:"monthly_churn",               label:"Monthly Churn",             unit:"#", color:"#ef4444", group:"Churn" },
  { key:"monthly_churn_pct",           label:"Monthly Churn %",           unit:"%", color:"#ef4444", group:"Churn" },

  // Unit economics
  { key:"cpa",                         label:"CPA",                       unit:"$", color:"#f97316", group:"Unit Economics" },
  { key:"dtc_cac",                     label:"DTC CAC",                   unit:"$", color:"#f97316", group:"Unit Economics" },
  { key:"x_cac",                       label:"X-CAC",                     unit:"$", color:"#ef4444", group:"Unit Economics" },
  { key:"nc_aov",                      label:"NC AOV",                    unit:"$", color:"#22c55e", group:"Unit Economics" },
  { key:"cashflow_net_per_new_sub",    label:"Cashflow Net $ / New Sub",  unit:"$", color:"#22c55e", group:"Unit Economics" },
  { key:"payback_period_months",       label:"Payback Period (mo)",       unit:"#", color:"#8b5cf6", group:"Unit Economics" },
  { key:"est_day1_gross_profit",       label:"Est Day-1 Gross Profit",    unit:"$", color:"#22c55e", group:"Unit Economics" },
  { key:"negative_cm_d1",              label:"Neg Contribution Margin D1",unit:"$", color:"#ef4444", group:"Unit Economics" },
  { key:"cash_to_recoup_d1",           label:"Cash to Recoup D1",         unit:"$", color:"#ef4444", group:"Unit Economics" },
  { key:"contribution_margin_pct_rev", label:"Contribution Margin % Rev", unit:"%", color:"#22c55e", group:"Unit Economics" },
  { key:"nc_gross_profit",             label:"NC Gross Profit",           unit:"$", color:"#22c55e", group:"Unit Economics" },
  { key:"nb_new_visit_pct_meta",       label:"NB New Visit % (Meta)",     unit:"%", color:"#1877f2", group:"Unit Economics" },

  // Operating costs
  { key:"opex",                        label:"OPEX",                      unit:"$", color:"#eab308", group:"OpEx & Costs" },
  { key:"opex_budget_10m",             label:"$10M OPEX Budget",          unit:"$", color:"#94a3b8", group:"OpEx & Costs" },
  { key:"interest_expense",            label:"Interest Expense",          unit:"$", color:"#ef4444", group:"OpEx & Costs" },
  { key:"marketing_other",             label:"Marketing Other",           unit:"$", color:"#f97316", group:"OpEx & Costs" },
  { key:"marketing_total",             label:"Marketing (Total)",         unit:"$", color:"#f97316", group:"OpEx & Costs" },
  { key:"sampling_spend",              label:"Sampling",                  unit:"$", color:"#94a3b8", group:"OpEx & Costs" },
  { key:"impact_1pct",                 label:"Impact 1%",                 unit:"$", color:"#22c55e", group:"OpEx & Costs" },
  { key:"dtc_processing_fees",         label:"DTC Processing Fees",       unit:"$", color:"#94a3b8", group:"OpEx & Costs" },
  { key:"cogs",                        label:"COGS",                      unit:"$", color:"#ef4444", group:"OpEx & Costs" },
  { key:"sales_tax",                   label:"Sales Tax",                 unit:"$", color:"#94a3b8", group:"OpEx & Costs" },
  { key:"az_cogs_fees_tax",            label:"Amazon COGS + Fees + Tax",  unit:"$", color:"#f59e0b", group:"OpEx & Costs" },

  // Traffic
  { key:"traffic",                     label:"Sessions",                  unit:"#", color:"#4f7fff", group:"Traffic" },
  { key:"blended_cvr",                 label:"Blended CVR",               unit:"%", color:"#8b5cf6", group:"Traffic" },
  { key:"tryeb_sessions",              label:"TryEB Sessions",            unit:"#", color:"#4f7fff", group:"Traffic" },
  { key:"pages_sessions",              label:"Pages Sessions",            unit:"#", color:"#4f7fff", group:"Traffic" },
  { key:"hydrogen_sessions",           label:"Hydrogen Sessions",         unit:"#", color:"#4f7fff", group:"Traffic" },

  // Amazon
  { key:"amazon_revenue",              label:"Amazon Revenue",            unit:"$", color:"#f59e0b", group:"Amazon" },
  { key:"amazon_direct",               label:"Amazon Direct",             unit:"$", color:"#f59e0b", group:"Amazon" },
  { key:"amazon_total_orders",         label:"Amazon Orders",             unit:"#", color:"#f59e0b", group:"Amazon" },
  { key:"amz_net_subs",                label:"AMZ Net Subs",              unit:"#", color:"#f59e0b", group:"Amazon" },
  { key:"amz_new_customers",           label:"AMZ New Customers",         unit:"#", color:"#f59e0b", group:"Amazon" },
  { key:"amz_new_customers_weekly",    label:"AMZ New Customers (Weekly)",unit:"#", color:"#f59e0b", group:"Amazon" },
  { key:"amazon_glance_views",         label:"Amazon Glance Views",       unit:"#", color:"#f59e0b", group:"Amazon" },
  { key:"amazon_cvr",                  label:"Amazon CVR",                unit:"%", color:"#f59e0b", group:"Amazon" },

  // Walmart
  { key:"wmt_daily_sales",             label:"Walmart Digital Sales",     unit:"$", color:"#0071dc", group:"Walmart" },

  // Upsell
  { key:"upsell_take_rate",            label:"Upsell Take Rate",          unit:"%", color:"#8b5cf6", group:"Upsell" },
  { key:"laundry_upsell_take_rate",    label:"Laundry Upsell Take Rate",  unit:"%", color:"#8b5cf6", group:"Upsell" },
  { key:"laundry_upsell_rev",          label:"Laundry Upsell Rev",        unit:"$", color:"#06b6d4", group:"Upsell" },
  { key:"laundry_upsell_product_rev_pct", label:"Laundry Upsell % Rev",   unit:"%", color:"#8b5cf6", group:"Upsell" },
  { key:"dish_upsell_take_rate",       label:"Dish Upsell Take Rate",     unit:"%", color:"#8b5cf6", group:"Upsell" },
  { key:"dish_upsell_product_rev",     label:"Dish Upsell Product Rev",   unit:"$", color:"#06b6d4", group:"Upsell" },
  { key:"dish_upsell_product_rev_pct", label:"Dish Upsell % Rev",         unit:"%", color:"#8b5cf6", group:"Upsell" },

  // Misc
  { key:"units_shipped",               label:"Units Shipped",             unit:"#", color:"#4f7fff", group:"Other" },
];

const fmtVal = (v, unit, compact=true) => {
  if (v == null || v === undefined) return "-";
  const n = Number(v);
  if (isNaN(n)) return "-";
  if (unit === "$") return fmt$(n, compact);
  if (unit === "%") return n.toFixed(1) + "%";
  if (unit === "x") return n.toFixed(2) + "x";
  return compact && n >= 1e6 ? (n/1e6).toFixed(1)+"M" : compact && n >= 1e3 ? (n/1e3).toFixed(1)+"K" : n.toLocaleString();
};
const MONTH_NAMES = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

// ── Mini SVG Bar Chart ──────────────────────────────────────────────────────
function BarChart({ data, color = T.accent, height = 60 }) {
  if (!data?.length) return null;
  const vals = data.map(d => d.value ?? 0);
  const max = Math.max(...vals, 1);
  const w = 500, h = height;
  const barW = Math.max(2, (w / vals.length) - 2);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width:"100%", height }} preserveAspectRatio="none">
      {vals.map((v, i) => {
        const bh = Math.max(2, (v / max) * h);
        return (
          <g key={i}>
            <rect x={i * (w/vals.length)} y={h - bh} width={barW} height={bh}
              fill={v < 0 ? "#ef4444" : color} opacity={i === vals.length-1 ? 1 : 0.7} rx={1} />
          </g>
        );
      })}
    </svg>
  );
}

// ── Mini SVG Line Chart ─────────────────────────────────────────────────────
function LineChart({ data, color = T.accent, height = 60, showArea = true }) {
  if (!data?.length || data.length < 2) return null;
  const vals = data.map(d => d.value ?? 0);
  const min = Math.min(...vals), max = Math.max(...vals);
  const range = max - min || 1;
  const w = 500, h = height, pad = 4;
  const pts = vals.map((v, i) => `${(i/(vals.length-1))*w},${h-pad - ((v-min)/range)*(h-2*pad)}`).join(" ");
  const areaPath = `M 0,${h} L ${pts.split(" ").map((p,i) => i===0 ? p.replace(/^\d+/,"0") : p).join(" L ")} L ${w},${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width:"100%", height }} preserveAspectRatio="none">
      {showArea && <path d={areaPath} fill={color} opacity={0.08} />}
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {/* Last point dot */}
      {(() => {
        const lastPt = pts.split(" ").pop()?.split(",");
        if (!lastPt) return null;
        return <circle cx={lastPt[0]} cy={lastPt[1]} r={3} fill={color} />;
      })()}
    </svg>
  );
}

// ── AI Chart Renderer ──────────────────────────────────────────────────────
function AIChart({ chart }) {
  if (!chart?.data?.length) return null;
  const { type="bar", title, data, series=[], colors=["#4f7fff","#22c55e","#f97316"] } = chart;
  const max = Math.max(...data.map(d => Math.max(d.value??0, d.value2??0, d.value3??0)), 1);
  const h = 180, w = 600, pad = { top:20, right:10, bottom:30, left:60 };
  const iw = w - pad.left - pad.right, ih = h - pad.top - pad.bottom;

  if (type === "bar") {
    const bw = Math.max(4, (iw / data.length) - 6);
    return (
      <div style={{ background:T.surface2, border:`1px solid ${T.border}`, borderRadius:10, padding:16, marginTop:12 }}>
        {title && <div style={{ fontSize:13, fontWeight:700, color:T.text, marginBottom:12 }}>{title}</div>}
        <svg viewBox={`0 0 ${w} ${h}`} style={{ width:"100%", maxHeight:h }}>
          <g transform={`translate(${pad.left},${pad.top})`}>
            {/* Y-axis gridlines */}
            {[0,.25,.5,.75,1].map(f => (
              <g key={f}>
                <line x1={0} y1={ih*(1-f)} x2={iw} y2={ih*(1-f)} stroke={T.border} strokeWidth={0.5} />
                <text x={-4} y={ih*(1-f)+4} textAnchor="end" fontSize={9} fill={T.text3}>{fmt$(max*f,true)}</text>
              </g>
            ))}
            {/* Bars */}
            {data.map((d, i) => {
              const x = (i/data.length)*iw;
              const bh = Math.max(2, ((d.value??0)/max)*ih);
              return (
                <g key={i}>
                  <rect x={x+(bw*0.1)} y={ih-bh} width={bw*0.8} height={bh} fill={colors[0]} rx={2} opacity={0.9} />
                  {d.value2!=null && <rect x={x+bw*0.5} y={ih-((d.value2/max)*ih)} width={bw*0.4} height={(d.value2/max)*ih} fill={colors[1]} rx={2} opacity={0.7} />}
                  <text x={x+bw*0.5} y={ih+14} textAnchor="middle" fontSize={9} fill={T.text3}>{d.label}</text>
                </g>
              );
            })}
          </g>
        </svg>
        {series.length > 0 && (
          <div style={{ display:"flex", gap:16, marginTop:8 }}>
            {series.map((s,i) => <div key={s} style={{ display:"flex", alignItems:"center", gap:4, fontSize:11, color:T.text3 }}><div style={{ width:10, height:10, borderRadius:2, background:colors[i]||T.accent }} />{s}</div>)}
          </div>
        )}
      </div>
    );
  }

  if (type === "line" || type === "area") {
    const points = data.map((d, i) => {
      const x = pad.left + (i/(data.length-1)) * iw;
      const y = pad.top + ih - ((d.value??0)/max) * ih;
      return `${x},${y}`;
    }).join(" ");
    const areaPath = `M ${pad.left},${pad.top+ih} L ${points.split(" ").join(" L ")} L ${pad.left+iw},${pad.top+ih} Z`;
    return (
      <div style={{ background:T.surface2, border:`1px solid ${T.border}`, borderRadius:10, padding:16, marginTop:12 }}>
        {title && <div style={{ fontSize:13, fontWeight:700, color:T.text, marginBottom:12 }}>{title}</div>}
        <svg viewBox={`0 0 ${w} ${h}`} style={{ width:"100%", maxHeight:h }}>
          {[0,.25,.5,.75,1].map(f => (
            <g key={f}>
              <line x1={pad.left} y1={pad.top+ih*(1-f)} x2={pad.left+iw} y2={pad.top+ih*(1-f)} stroke={T.border} strokeWidth={0.5} />
              <text x={pad.left-4} y={pad.top+ih*(1-f)+4} textAnchor="end" fontSize={9} fill={T.text3}>{fmt$(max*f)}</text>
            </g>
          ))}
          {type==="area" && <path d={areaPath} fill={colors[0]} opacity={0.1} />}
          <polyline points={points} fill="none" stroke={colors[0]} strokeWidth={2} strokeLinejoin="round" />
          {data.map((d,i) => {
            const x = pad.left + (i/(data.length-1))*iw;
            const y = pad.top + ih - ((d.value??0)/max)*ih;
            return <text key={i} x={x} y={pad.top+ih+14} textAnchor="middle" fontSize={9} fill={T.text3}>{d.label}</text>;
          })}
        </svg>
      </div>
    );
  }

  return null;
}

// ── KPI Card ────────────────────────────────────────────────────────────────
function KPICard({ label, value, prev, unit="$", sparkData, color }) {
  const change = prev && value ? ((value - prev) / Math.abs(prev)) * 100 : null;
  const isUp = change > 0;
  const cardColor = color || (value < 0 ? "#ef4444" : T.accent);
  return (
    <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:12, padding:"16px 18px", display:"flex", flexDirection:"column", gap:8 }}>
      <div style={{ fontSize:11, fontWeight:600, color:T.text3, textTransform:"uppercase", letterSpacing:0.5 }}>{label}</div>
      <div style={{ fontSize:26, fontWeight:800, color:cardColor, lineHeight:1 }}>
        {unit==="$" ? fmt$(value) : unit==="%" ? fmtPct(value) : fmtN(value)}
      </div>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8 }}>
        {change != null && (
          <span style={{ fontSize:11, fontWeight:600, color:isUp?"#22c55e":"#ef4444" }}>
            {isUp?"▲":"▼"} {Math.abs(change).toFixed(1)}% vs prev
          </span>
        )}
        {sparkData?.length > 1 && (
          <div style={{ flex:1, maxWidth:80, height:28 }}>
            <LineChart data={sparkData} color={cardColor} height={28} showArea={false} />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Chat Message ────────────────────────────────────────────────────────────
function ChatMessage({ msg }) {
  const isUser = msg.role === "user";
  return (
    <div style={{ display:"flex", gap:10, marginBottom:16, flexDirection:isUser?"row-reverse":"row", alignItems:"flex-start" }}>
      <div style={{ width:28, height:28, borderRadius:14, flexShrink:0,
        background:isUser?"#4f7fff20":"#22c55e20",
        border:`1px solid ${isUser?"#4f7fff50":"#22c55e50"}`,
        display:"flex", alignItems:"center", justifyContent:"center",
        fontSize:12, fontWeight:700, color:isUser?"#4f7fff":"#22c55e" }}>
        {isUser?"B":"AI"}
      </div>
      <div style={{ maxWidth:"80%", minWidth:0 }}>
        <div style={{
          background:isUser?T.accentDim:T.surface2,
          border:`1px solid ${isUser?T.accent+"40":T.border}`,
          borderRadius:isUser?"12px 2px 12px 12px":"2px 12px 12px 12px",
          padding:"10px 14px", fontSize:13, color:T.text, lineHeight:1.7,
          whiteSpace:"pre-wrap",
        }}>{msg.content}</div>
        {msg.chart && <AIChart chart={msg.chart} />}
      </div>
    </div>
  );
}

// ── Suggested Prompts ───────────────────────────────────────────────────────
const PROMPTS = [
  "Show me revenue by month as a bar chart",
  "What's our ROAS trend and what's driving it?",
  "Compare Jan vs Feb performance",
  "What was our best day this month?",
  "Show ad spend vs revenue over time",
  "What's our net margin trend?",
  "Which month had the highest revenue?",
  "Analyze our March performance so far",
];

// ── Country code → name map ─────────────────────────────────────────────────
const COUNTRY_NAMES = {
  US:"United States",CA:"Canada",GB:"United Kingdom",AU:"Australia",DE:"Germany",FR:"France",
  JP:"Japan",BR:"Brazil",MX:"Mexico",IN:"India",IT:"Italy",ES:"Spain",NL:"Netherlands",
  SE:"Sweden",NO:"Norway",DK:"Denmark",FI:"Finland",CH:"Switzerland",AT:"Austria",BE:"Belgium",
  PT:"Portugal",IE:"Ireland",NZ:"New Zealand",SG:"Singapore",HK:"Hong Kong",KR:"South Korea",
  TW:"Taiwan",MY:"Malaysia",PH:"Philippines",TH:"Thailand",ID:"Indonesia",VN:"Vietnam",
  PL:"Poland",CZ:"Czech Republic",RO:"Romania",HU:"Hungary",GR:"Greece",HR:"Croatia",
  BG:"Bulgaria",SK:"Slovakia",SI:"Slovenia",LT:"Lithuania",LV:"Latvia",EE:"Estonia",
  ZA:"South Africa",NG:"Nigeria",KE:"Kenya",EG:"Egypt",AE:"United Arab Emirates",
  SA:"Saudi Arabia",IL:"Israel",TR:"Turkey",RU:"Russia",UA:"Ukraine",CO:"Colombia",
  AR:"Argentina",CL:"Chile",PE:"Peru",EC:"Ecuador",VE:"Venezuela",DO:"Dominican Republic",
  CR:"Costa Rica",PA:"Panama",GT:"Guatemala",PR:"Puerto Rico",JM:"Jamaica",TT:"Trinidad & Tobago",
  IS:"Iceland",LU:"Luxembourg",MT:"Malta",CY:"Cyprus",RS:"Serbia",BA:"Bosnia",AL:"Albania",
  MK:"North Macedonia",ME:"Montenegro",QA:"Qatar",KW:"Kuwait",BH:"Bahrain",OM:"Oman",
  JO:"Jordan",LB:"Lebanon",PK:"Pakistan",BD:"Bangladesh",LK:"Sri Lanka",MM:"Myanmar",
  KH:"Cambodia",LA:"Laos",NP:"Nepal",MN:"Mongolia",XX:"Unknown",
};

// ── Shopify SKU Tab ─────────────────────────────────────────────────────────
function ShopifySkuTab() {
  const { isMobile } = useResponsive();
  const [skuData, setSkuData] = useState([]);
  const [skuLoading, setSkuLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(null);
  const [skuView, setSkuView] = useState("sku_summary");
  const [skuDateRange, setSkuDateRange] = useState(7);
  const [showSetup, setShowSetup] = useState(false);
  const [skuSearch, setSkuSearch] = useState("");
  const [skuCountries, setSkuCountries] = useState([]); // empty = all
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const [dateFrom, setDateFrom] = useState(() => new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10));
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [countryMode, setCountryMode] = useState("all"); // "all" | "selected"
  const [skuMode, setSkuMode] = useState("all"); // "all" | "primary"
  const [primarySkus, setPrimarySkus] = useState([]); // [{id, name, display_sku, category, members: [{sku, unit_multiplier}]}]

  useEffect(() => {
    const loadPrimary = async () => {
      const { data: groups } = await supabase.from("shopify_primary_skus").select("*").order("name");
      const { data: members } = await supabase.from("shopify_primary_sku_members").select("*");
      const ps = (groups || []).map(g => ({
        ...g,
        members: (members || []).filter(m => m.primary_sku_id === g.id),
      }));
      setPrimarySkus(ps);
    };
    loadPrimary();
  }, []);

  const setQuickRange = (days, label) => {
    const to = new Date();
    const from = new Date(Date.now() - days * 86400000);
    setDateFrom(from.toISOString().slice(0, 10));
    setDateTo(to.toISOString().slice(0, 10));
    setSkuDateRange(days);
  };
  const setYesterday = () => {
    const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    setDateFrom(y);
    setDateTo(y);
    setSkuDateRange(1);
  };

  useEffect(() => {
    const load = async () => {
      setSkuLoading(true);
      const { data } = await supabase.from("shopify_sku_daily").select("*")
        .gte("date", dateFrom).lte("date", dateTo).order("date", { ascending: false }).order("units_sold", { ascending: false });
      setSkuData(data || []);
      setSkuLoading(false);
    };
    load();
  }, [dateFrom, dateTo]);

  const runSync = async (daysBack) => {
    setSyncing(true);
    let totalOrders = 0, totalRows = 0, daysComplete = 0, errors = 0;
    const totalDays = daysBack;

    try {
      // Process one day at a time, newest first
      for (let d = 0; d < daysBack; d++) {
        const targetDate = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
        daysComplete = d + 1;
        setSyncProgress({ day: daysComplete, totalDays, date: targetDate, orders: totalOrders, rows: totalRows, errors });

        let retries = 0;
        let success = false;
        while (retries < 2 && !success) {
          try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 55000); // 55s timeout
            const res = await fetch("https://upbjdmnykheubxkuknuj.supabase.co/functions/v1/shopify-sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "day_sync", date: targetDate }),
              signal: controller.signal,
            });
            clearTimeout(timeout);
            const data = await res.json();
            if (data.success) {
              totalOrders += data.orders || 0;
              totalRows += data.rows || 0;
              success = true;
            } else {
              console.error(`Sync error for ${targetDate}:`, data.error);
              retries++;
              if (retries < 2) await new Promise(r => setTimeout(r, 2000));
            }
          } catch (e) {
            console.error(`Sync timeout/error for ${targetDate}:`, e.message);
            retries++;
            if (retries < 2) await new Promise(r => setTimeout(r, 2000));
          }
        }
        if (!success) errors++;
        setSyncProgress({ day: daysComplete, totalDays, date: targetDate, orders: totalOrders, rows: totalRows, errors });

        // Delay between days to respect Shopify rate limits
        if (d < daysBack - 1) await new Promise(r => setTimeout(r, 500));
      }
    } catch (e) { console.error("Sync failed:", e); }
    setSyncing(false);
    setSyncProgress({ day: daysComplete, totalDays: totalDays, orders: totalOrders, rows: totalRows, errors, done: true });
    const { data: fresh } = await supabase.from("shopify_sku_daily").select("*")
      .gte("date", dateFrom).lte("date", dateTo).order("date", { ascending: false }).order("units_sold", { ascending: false });
    setSkuData(fresh || []);
  };

  const filtered = skuData.filter(r => {
    if (skuSearch && !r.sku.toLowerCase().includes(skuSearch.toLowerCase()) && !r.product_title?.toLowerCase().includes(skuSearch.toLowerCase())) return false;
    if (countryMode === "selected" && skuCountries.length > 0 && !skuCountries.includes(r.country_code)) return false;
    if (countryMode === "selected" && skuCountries.length === 0) return false; // deselect all = show nothing
    return true;
  });
  const countries = [...new Set(skuData.map(r => r.country_code))].sort();

  // Build SKU-to-primary mapping
  const skuToPrimary = {};
  for (const pg of primarySkus) {
    for (const m of pg.members) {
      skuToPrimary[m.sku] = { name: pg.name, display_sku: pg.display_sku, category: pg.category, multiplier: m.unit_multiplier || 1 };
    }
  }

  // Aggregate data
  const skuSummary = {};
  for (const r of filtered) {
    let key, label, productTitle;
    if (skuMode === "primary" && skuToPrimary[r.sku]) {
      const pg = skuToPrimary[r.sku];
      key = pg.name;
      label = pg.display_sku || pg.name;
      productTitle = pg.category || r.product_title;
    } else if (skuMode === "primary" && !skuToPrimary[r.sku]) {
      // SKU not in any primary group - show as-is under "Other"
      key = r.sku;
      label = r.sku;
      productTitle = r.product_title;
    } else {
      key = r.sku;
      label = r.sku;
      productTitle = r.product_title;
    }
    if (!skuSummary[key]) skuSummary[key] = { sku: label, product_title: productTitle, variant_title: r.variant_title, units: 0, revenue: 0, orders: 0, days: new Set(), is_primary: skuMode === "primary" && !!skuToPrimary[r.sku] };
    const mult = (skuMode === "primary" && skuToPrimary[r.sku]) ? skuToPrimary[r.sku].multiplier : 1;
    skuSummary[key].units += r.units_sold * mult;
    skuSummary[key].revenue += parseFloat(r.net_revenue) || 0;
    skuSummary[key].orders += r.orders_count;
    skuSummary[key].days.add(r.date);
  }
  const skuSummaryArr = Object.values(skuSummary).map(s => ({ ...s, days: s.days.size, avg_daily: s.days.size > 0 ? Math.round(s.units / s.days.size * 10) / 10 : 0 })).sort((a, b) => b.units - a.units);
  const totalUnits = filtered.reduce((s, r) => s + r.units_sold, 0);
  const totalRev = filtered.reduce((s, r) => s + (parseFloat(r.net_revenue) || 0), 0);
  const fmt = (v) => v >= 1000 ? `${(v/1000).toFixed(1)}k` : String(Math.round(v));
  const fmtD = (v) => `$${v >= 1000 ? (v/1000).toFixed(1) + "k" : v.toFixed(2)}`;

  if (showSetup) return <Suspense fallback={<div style={{ padding: 40, color: T.text3 }}>Loading...</div>}><ShopifySkuSetup onClose={() => setShowSetup(false)} /></Suspense>;

  return (
    <div style={{ flex: 1, overflow: "auto", padding: "16px 0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: T.text }}>Shopify SKU Sales</div>
        <button onClick={() => setShowSetup(true)}
          style={{ padding: "4px 10px", fontSize: 11, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text3, cursor: "pointer" }}>⚙ SKU Setup</button>
        {/* Date range quick buttons */}
        <div style={{ display: "flex", gap: 0, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, overflow: "hidden" }}>
          {[["Yesterday", () => setYesterday()], ["7d", () => setQuickRange(7)], ["14d", () => setQuickRange(14)], ["30d", () => setQuickRange(30)], ["90d", () => setQuickRange(90)], ["YTD", () => { const yr = new Date().getFullYear(); setDateFrom(`${yr}-01-01`); setDateTo(new Date().toISOString().slice(0,10)); setSkuDateRange(Math.floor((Date.now() - new Date(yr,0,1).getTime()) / 86400000)); }]].map(([label, fn]) => (
            <button key={label} onClick={fn}
              style={{ padding: "5px 10px", fontSize: 11, fontWeight: 600, background: "transparent", border: "none", borderRight: `1px solid ${T.border}`, color: T.text2, cursor: "pointer" }}
              onMouseEnter={e => e.currentTarget.style.background = T.accent + "15"}
              onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
              {label}
            </button>
          ))}
        </div>
        {/* Custom date range */}
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setSkuDateRange(0); }}
            style={{ padding: "4px 8px", fontSize: 11, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text, outline: "none" }} />
          <span style={{ fontSize: 11, color: T.text3 }}>→</span>
          <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setSkuDateRange(0); }}
            style={{ padding: "4px 8px", fontSize: 11, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text, outline: "none" }} />
        </div>
        <div style={{ position: "relative" }}>
          <button onClick={() => setShowCountryPicker(!showCountryPicker)}
            style={{ padding: "5px 10px", fontSize: 12, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text, cursor: "pointer", display: "flex", alignItems: "center", gap: 4, minWidth: 120 }}>
            🌍 {countryMode === "all" ? "All Countries" : `${skuCountries.length} selected`}
            <span style={{ fontSize: 8, marginLeft: 4 }}>▼</span>
          </button>
          {showCountryPicker && (
            <div style={{ position: "absolute", top: "100%", left: 0, marginTop: 4, zIndex: 100, background: T.surface, border: `1px solid ${T.border}`, borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,0.15)", width: 280, maxHeight: 360, display: "flex", flexDirection: "column" }}>
              <div style={{ padding: 8, borderBottom: `1px solid ${T.border}` }}>
                <input value={countrySearch} onChange={e => setCountrySearch(e.target.value)} placeholder="Search countries..."
                  autoFocus style={{ width: "100%", padding: "6px 10px", fontSize: 12, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text, outline: "none" }} />
              </div>
              <div style={{ padding: "4px 8px", borderBottom: `1px solid ${T.border}`, display: "flex", gap: 6 }}>
                <button onClick={() => { setCountryMode("all"); setSkuCountries([]); }} style={{ fontSize: 10, color: countryMode === "all" ? T.accent : T.text3, background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>All Countries</button>
                <button onClick={() => { setCountryMode("selected"); setSkuCountries([...countries]); }} style={{ fontSize: 10, color: T.text3, background: "none", border: "none", cursor: "pointer" }}>Select All</button>
                <button onClick={() => { setCountryMode("selected"); setSkuCountries([]); }} style={{ fontSize: 10, color: "#ef4444", background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>Deselect All</button>
              </div>
              <div style={{ flex: 1, overflow: "auto", padding: 4 }}>
                {countries.filter(c => {
                  if (!countrySearch) return true;
                  const q = countrySearch.toLowerCase();
                  const name = (COUNTRY_NAMES[c] || c).toLowerCase();
                  return c.toLowerCase().includes(q) || name.includes(q);
                }).map(c => (
                  <label key={c} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 8px", borderRadius: 4, cursor: "pointer", fontSize: 12 }}
                    onMouseEnter={e => e.currentTarget.style.background = T.surface2}
                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                    <input type="checkbox" checked={countryMode === "all" ? true : skuCountries.includes(c)}
                      onChange={() => {
                        if (countryMode === "all") {
                          // Switching from all to selective - deselect this one
                          setCountryMode("selected");
                          setSkuCountries(countries.filter(x => x !== c));
                        } else if (skuCountries.includes(c)) {
                          setSkuCountries(skuCountries.filter(x => x !== c));
                        } else {
                          const next = [...skuCountries, c];
                          if (next.length === countries.length) { setCountryMode("all"); setSkuCountries([]); }
                          else setSkuCountries(next);
                        }
                      }}
                      style={{ accentColor: T.accent }} />
                    <span style={{ fontWeight: 600, width: 24, color: T.text }}>{c}</span>
                    <span style={{ color: T.text3 }}>{COUNTRY_NAMES[c] || c}</span>
                  </label>
                ))}
              </div>
              <div style={{ padding: 6, borderTop: `1px solid ${T.border}`, textAlign: "center" }}>
                <button onClick={() => { setShowCountryPicker(false); setCountrySearch(""); }}
                  style={{ padding: "5px 14px", fontSize: 11, fontWeight: 600, background: T.accent, color: "#fff", border: "none", borderRadius: 6, cursor: "pointer" }}>Done</button>
              </div>
            </div>
          )}
        </div>
        <input value={skuSearch} onChange={e => setSkuSearch(e.target.value)} placeholder="Search SKU or product..."
          style={{ padding: "5px 10px", fontSize: 12, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text, outline: "none", width: 180 }} />
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <button onClick={() => runSync(7)} disabled={syncing}
            style={{ padding: "5px 12px", fontSize: 11, fontWeight: 600, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text2, cursor: "pointer" }}>
            {syncing ? "Syncing..." : "Sync 7d"}</button>
          <button onClick={() => runSync(30)} disabled={syncing}
            style={{ padding: "5px 12px", fontSize: 11, fontWeight: 600, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text2, cursor: "pointer" }}>30d</button>
          <button onClick={() => runSync(90)} disabled={syncing}
            style={{ padding: "5px 12px", fontSize: 11, fontWeight: 600, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text2, cursor: "pointer" }}>90d</button>
          <button onClick={() => { const jan1 = new Date(new Date().getFullYear(), 0, 1); const days = Math.ceil((Date.now() - jan1.getTime()) / 86400000); runSync(days); }} disabled={syncing}
            style={{ padding: "5px 12px", fontSize: 11, fontWeight: 600, background: T.accent, border: "none", borderRadius: 6, color: "#fff", cursor: "pointer" }}>YTD</button>
          <button onClick={() => runSync(180)} disabled={syncing}
            style={{ padding: "5px 12px", fontSize: 11, fontWeight: 600, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, color: T.text2, cursor: "pointer" }}>6mo</button>
        </div>
      </div>
      {syncProgress && (
        <div style={{ padding: "10px 14px", borderRadius: 8, background: syncProgress.done ? "#22c55e15" : T.accentDim, border: `1px solid ${syncProgress.done ? "#22c55e40" : T.accent + "40"}`, marginBottom: 12, fontSize: 12 }}>
          {syncProgress.done
            ? `✅ Sync complete - ${syncProgress.day} days, ${syncProgress.orders.toLocaleString()} orders, ${syncProgress.rows.toLocaleString()} SKU rows${syncProgress.errors ? ` (${syncProgress.errors} days failed)` : ""}`
            : `⏳ Day ${syncProgress.day} of ${syncProgress.totalDays} (${syncProgress.date}) - ${syncProgress.orders.toLocaleString()} orders, ${syncProgress.rows.toLocaleString()} rows${syncProgress.errors ? ` · ${syncProgress.errors} errors` : ""}`}
          {syncing && syncProgress.totalDays > 0 && (
            <div style={{ marginTop: 6, height: 4, background: T.border, borderRadius: 2, overflow: "hidden" }}>
              <div style={{ height: "100%", background: T.accent, borderRadius: 2, transition: "width 0.3s", width: `${Math.round((syncProgress.day / syncProgress.totalDays) * 100)}%` }} />
            </div>
          )}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "repeat(4, 1fr)", gap: 10, marginBottom: 16 }}>
        {[
          { label: "Total Units", value: fmt(totalUnits), color: "#22c55e" },
          { label: "Net Revenue", value: fmtD(totalRev), color: "#3b82f6" },
          { label: "Unique SKUs", value: skuSummaryArr.length, color: "#8b5cf6" },
          { label: "Avg Units/Day", value: skuDateRange > 0 ? (totalUnits / Math.min(skuDateRange, Math.max(skuSummaryArr[0]?.days || 1, 1))).toFixed(0) : "-", color: "#f97316" },
        ].map(({ label, value, color }) => (
          <div key={label} style={{ padding: "12px 14px", borderRadius: 8, background: T.surface, border: `1px solid ${T.border}` }}>
            <div style={{ fontSize: 10, color: T.text3, textTransform: "uppercase", fontWeight: 700, letterSpacing: 0.5 }}>{label}</div>
            <div style={{ fontSize: 20, fontWeight: 800, color, marginTop: 4 }}>{value}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 0, borderBottom: `1px solid ${T.border}`, marginBottom: 12, alignItems: "center" }}>
        {[["sku_summary", "By SKU"], ["daily", "Daily Detail"]].map(([k, l]) => (
          <button key={k} onClick={() => setSkuView(k)}
            style={{ padding: "8px 14px", fontSize: 12, fontWeight: skuView === k ? 700 : 400, color: skuView === k ? T.accent : T.text3, background: "none", border: "none", borderBottom: skuView === k ? `2px solid ${T.accent}` : "2px solid transparent", cursor: "pointer" }}>{l}</button>
        ))}
        {/* Primary / All SKU toggle */}
        <div style={{ marginLeft: "auto", display: "flex", background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, overflow: "hidden" }}>
          <button onClick={() => setSkuMode("all")}
            style={{ padding: "4px 12px", fontSize: 11, fontWeight: 600, background: skuMode === "all" ? T.accent : "transparent", color: skuMode === "all" ? "#fff" : T.text3, border: "none", cursor: "pointer" }}>All SKUs</button>
          <button onClick={() => setSkuMode("primary")}
            style={{ padding: "4px 12px", fontSize: 11, fontWeight: 600, background: skuMode === "primary" ? T.accent : "transparent", color: skuMode === "primary" ? "#fff" : T.text3, border: "none", cursor: "pointer" }}>Primary SKUs</button>
        </div>
      </div>
      {skuLoading ? <div style={{ color: T.text3, fontSize: 13 }}>Loading...</div> : (
        <>
          {skuView === "sku_summary" && (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead><tr style={{ borderBottom: `1px solid ${T.border}` }}>
                {["SKU", "Product", "Variant", "Units", "Revenue", "Orders", "Days", "Avg/Day"].map(h => (
                  <th key={h} style={{ padding: "6px 8px", textAlign: ["SKU","Product","Variant"].includes(h) ? "left" : "right", fontSize: 10, fontWeight: 700, color: T.text3, textTransform: "uppercase" }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>{skuSummaryArr.map(s => (
                <tr key={s.sku} style={{ borderBottom: `1px solid ${T.border}` }}>
                  <td style={{ padding: "6px 8px", fontWeight: 600, fontFamily: "monospace", fontSize: 11, color: T.accent }}>{s.sku}</td>
                  <td style={{ padding: "6px 8px", color: T.text, maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.product_title}</td>
                  <td style={{ padding: "6px 8px", color: T.text3 }}>{s.variant_title || "-"}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700 }}>{s.units.toLocaleString()}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: "#22c55e", fontWeight: 600 }}>${s.revenue.toFixed(2)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: T.text2 }}>{s.orders.toLocaleString()}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: T.text3 }}>{s.days}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 600, color: "#f97316" }}>{s.avg_daily}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {skuView === "daily" && (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead><tr style={{ borderBottom: `1px solid ${T.border}` }}>
                {["Date", "SKU", "Product", "Country", "Units", "Gross $", "Discounts", "Net $", "Orders", "Avg Price"].map(h => (
                  <th key={h} style={{ padding: "6px 8px", textAlign: ["Date","SKU","Product","Country"].includes(h) ? "left" : "right", fontSize: 10, fontWeight: 700, color: T.text3, textTransform: "uppercase" }}>{h}</th>
                ))}
              </tr></thead>
              <tbody>{filtered.slice(0, 200).map((r, i) => (
                <tr key={i} style={{ borderBottom: `1px solid ${T.border}` }}>
                  <td style={{ padding: "6px 8px", color: T.text3 }}>{r.date}</td>
                  <td style={{ padding: "6px 8px", fontFamily: "monospace", fontSize: 11, color: T.accent, fontWeight: 600 }}>{r.sku}</td>
                  <td style={{ padding: "6px 8px", color: T.text, maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.product_title}</td>
                  <td style={{ padding: "6px 8px", color: T.text3 }}>{r.country_code}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700 }}>{r.units_sold}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: T.text2 }}>${parseFloat(r.gross_revenue).toFixed(2)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: "#ef4444" }}>${parseFloat(r.discounts).toFixed(2)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: "#22c55e", fontWeight: 600 }}>${parseFloat(r.net_revenue).toFixed(2)}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: T.text3 }}>{r.orders_count}</td>
                  <td style={{ padding: "6px 8px", textAlign: "right", color: T.text3 }}>${parseFloat(r.avg_unit_price).toFixed(2)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
          {filtered.length === 0 && !skuLoading && (
            <div style={{ textAlign: "center", padding: "40px 0", color: T.text3 }}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>🛒</div>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>No SKU data yet</div>
              <div style={{ fontSize: 12 }}>Click a sync button above to pull order data from Shopify</div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Main Scoreboard View ────────────────────────────────────────────────────
export default function ScoreboardView() {
  const { isMobile } = useResponsive();
  const { orgId } = useAuth();
  const [metrics, setMetrics] = useState([]);
  const [monthly, setMonthly] = useState({});
  const [monthlyPrev, setMonthlyPrev] = useState({});
  const [daily, setDaily] = useState({});
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [health, setHealth] = useState([]);          // stale metrics from v_scoreboard_metric_health
  const [remap, setRemap] = useState(null);          // suggestions from scoreboard-remap
  const [remapOpen, setRemapOpen] = useState(false);
  const [remapLoading, setRemapLoading] = useState(false);
  const [approving, setApproving] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedMetric, setSelectedMetric] = useState(null);
  const [dailyView, setDailyView] = useState("cards");
  const [tableViewPage, setTableViewPage] = useState(0);
  const [aiSummary, setAiSummary] = useState(null);
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false);
  const [userCards, setUserCards] = useState(null); // null = use defaults, [] = custom
  const [showCardCustomize, setShowCardCustomize] = useState(false);
  // Search query for the customize-cards modal; reset on close.
  const [cardSearch, setCardSearch] = useState("");
  const [userId, setUserId] = useState(null);
  const chatEndRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => { loadData(); }, [orgId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior:"smooth" });
  }, [messages]);

  const loadData = async () => {
    const yr = new Date().getFullYear();
    const [{ data: mets }, { data: metsPrev }] = await Promise.all([
      supabase.from("okr_financial_metrics").select("*, okr_financial_monthly(month, actual, target)").eq("year", yr).order("sort_order"),
      supabase.from("okr_financial_metrics").select("*, okr_financial_monthly(month, actual, target)").eq("year", yr - 1).order("sort_order"),
    ]);

    // Fetch daily data in parallel with only the columns the daily map needs.
    // (Previously: up to ~36 SEQUENTIAL round-trips of select("*").)
    const pageSize = 1000;
    const { count: dailyCount } = await supabase
      .from("scoreboard_daily")
      .select("*", { count: "exact", head: true })
      .eq("org_id", orgId);
    const pageCount = Math.max(1, Math.ceil((dailyCount || 0) / pageSize));
    const pageResults = await Promise.all(
      Array.from({ length: pageCount }, (_, p) =>
        supabase.from("scoreboard_daily")
          .select("metric_key,date,value")
          .eq("org_id", orgId)
          .order("date", { ascending: false })
          .range(p * pageSize, (p + 1) * pageSize - 1)
      )
    );
    const dailyRows = pageResults.flatMap(r => r.data || []);

    // Build monthly map
    const mMap = {};
    for (const m of (mets||[])) {
      mMap[m.metric_key] = { ...m, monthly: m.okr_financial_monthly || [] };
    }
    setMetrics(mets||[]);
    setMonthly(mMap);

    // Build previous year monthly map
    const mMapPrev = {};
    for (const m of (metsPrev||[])) {
      mMapPrev[m.metric_key] = { ...m, monthly: m.okr_financial_monthly || [] };
    }
    setMonthlyPrev(mMapPrev);

    // Build daily map { metric_key: [{date, value, label}] } newest first
    const dMap = {};
    for (const r of (dailyRows||[])) {
      if (!dMap[r.metric_key]) dMap[r.metric_key] = [];
      dMap[r.metric_key].push({ date:r.date, value:Number(r.value), label:r.date?.slice(5) });
    }
    setDaily(dMap);
    if (Object.keys(dMap).length) {
      setSelectedMetric(Object.keys(dMap)[0]);
    }
    // Load user's custom KPI card preferences
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (uid) {
      setUserId(uid);
      const { data: uc } = await supabase.from("scoreboard_user_cards").select("*").eq("user_id", uid).order("sort_order");
      if (uc && uc.length > 0) setUserCards(uc);
    }
    setLoading(false);
  };

  // Build monthly aggregates from daily data
  const buildMonthlyAgg = (dailyMap, filterYear) => {
    const agg = {};
    const yrStr = filterYear ? String(filterYear) : null;
    for (const [key, rows] of Object.entries(dailyMap)) {
      const meta = METRIC_META[key] || { label: key, unit: "#", color: T.accent };
      agg[key] = { label: meta.label, unit: meta.unit, color: meta.color, months: {} };
      for (const row of rows) {
        if (yrStr && !row.date?.startsWith(yrStr)) continue;
        const m = parseInt(row.date?.slice(5, 7));
        if (!m) continue;
        if (!agg[key].months[m]) agg[key].months[m] = { total: 0, days: 0, min: Infinity, max: -Infinity };
        agg[key].months[m].total += row.value;
        agg[key].months[m].days++;
        agg[key].months[m].avg = agg[key].months[m].total / agg[key].months[m].days;
        if (row.value < agg[key].months[m].min) agg[key].months[m].min = row.value;
        if (row.value > agg[key].months[m].max) agg[key].months[m].max = row.value;
      }
    }
    console.log("[Scoreboard] buildMonthlyAgg for year", filterYear, "| keys:", Object.keys(agg).length, "| revenue months:", Object.keys(agg["revenue"]?.months || {}));
    return agg;
  };

  const fetchAiSummary = async (dailyMap) => {
    setAiSummaryLoading(true);
    // Build context client-side from already-loaded data - no extra DB call needed
    const dates = [...new Set(Object.values(dailyMap).flat().map(r => r.date))].sort().reverse();
    const yesterday = dates[1] || dates[0];
    if (!yesterday) { setAiSummaryLoading(false); return; }

    const lines = Object.entries(dailyMap).map(([key, rows]) => {
      const meta = METRIC_META[key];
      const todayRow = rows[0];
      const prevRow = rows.find(r => r.date < todayRow?.date);
      const v = todayRow?.value;
      const chg = v != null && prevRow?.value != null && prevRow.value !== 0
        ? ` (${v > prevRow.value ? "+" : ""}${(((v - prevRow.value) / Math.abs(prevRow.value)) * 100).toFixed(1)}% DoD)`
        : "";
      return `${meta?.label || key}: ${fmtVal(v, meta?.unit || "#", false)}${chg}`;
    }).join("\n");

    const context = `As of ${dates[0]}:\n${lines}`;

    try {
      const { data, error: invokeErr } = await invokeFunction("scoreboard-chat", {
        body: {
          question: `Give me a sharp 3-4 sentence executive summary of the latest day's performance. Focus on revenue vs spend, subscription health (net subs vs cancels), and the single most important trend or concern. Be direct and specific with numbers. Flowing prose only, no bullet points.`,
          context,
          messages: [],
          debug: false,
        },
      });
      if (invokeErr) {
        setAiSummary({ text: `⚠️ Error: ${invokeErr.message}`, date: dates[0] });
      } else if (data?.text) {
        setAiSummary({ text: data.text, date: dates[0] });
      } else if (data?.error) {
        setAiSummary({ text: `⚠️ ${data.error}`, date: dates[0] });
      }
    } catch(e) {
      setAiSummary({ text: `⚠️ Error: ${e}`, date: dates[0] });
    }
    setAiSummaryLoading(false);
  };

  const loadHealth = useCallback(async () => {
    const { data } = await supabase
      .from("v_scoreboard_metric_health")
      .select("metric_key,metric_label,last_date,days_behind,status,mapped_header")
      .neq("status", "ok")
      .order("days_behind", { ascending: false });
    setHealth(data || []);
  }, []);

  // Declared after loadHealth: referencing it in an effect placed earlier in the
  // component body hits the temporal dead zone and crashes the whole module.
  useEffect(() => { loadHealth(); }, [loadHealth]);

  const visibleStale = (remap?.stale || []).filter(m => !m.approved);
  const resolvedCount = (remap?.stale || []).filter(m => m.approved).length;

  const loadSuggestions = async () => {
    setRemapLoading(true); setRemapOpen(true);
    const { data, error } = await invokeFunction("scoreboard-remap", { body: {} });
    setRemapLoading(false);
    setRemap(error ? { error: error.message } : data);
  };

  const approveMapping = async (metricKey, headerName) => {
    if (!confirm(`Point "${metricKey}" at the sheet column "${headerName}"?\n\nThe next sync will read this column. Existing history is not changed.`)) return;
    setApproving(metricKey + headerName);
    const { error } = await invokeFunction("scoreboard-remap", { body: { approve: { metric_key: metricKey, sheet_header: headerName, note: "approved in Helm" } } });
    setApproving(null);
    if (error) { alert("Could not save: " + error.message); return; }
    setRemap(r => r && ({ ...r, stale: (r.stale || []).map(m => m.metric_key === metricKey ? { ...m, current_mapping: headerName, approved: true } : m) }));
    await loadHealth();
  };

  // Latest warehouse (Metabase) copy behind the Scoreboard: when the data
  // team's table was rebuilt, when Helm copied it, and whether that rebuild
  // came after the last day ended (otherwise yesterday may still be partial).
  const [whStatus, setWhStatus] = useState(null);
  const loadWhStatus = useCallback(async () => {
    const { data } = await supabase.from("wh_sync_status").select("*").eq("task", "scorecard").maybeSingle();
    setWhStatus(data || null);
  }, []);
  useEffect(() => { loadWhStatus(); }, [loadWhStatus]);

  const syncSheet = async () => {
    setSyncing(true);
    setActiveTab("chat");
    try {
      const { data: w, error: we } = await invokeFunction("scoreboard-refresh", { body: {} });
      if (we || !w?.ok) {
        setMessages(p => [...p, { role:"assistant", content:`⚠️ Metabase sync error: ${we?.message || (w?.errors||[]).join("; ") || "unknown"}` }]);
      } else {
        const sc = w.results?.scorecard || {}, sb = w.results?.scoreboard || {};
        const built = sc.source_built_at ? new Date(sc.source_built_at).toLocaleString([], { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }) : "unknown";
        const verdict = sc.complete === true ? `✅ Complete: the data team rebuilt it after ${sc.through} ended.`
          : sc.complete === false ? `⚠️ The data team hasn't rebuilt since ${sc.through} ended, so that day may be partial. Their rebuilds run around 7:45am and 11:45am ET.`
          : "Couldn't read when the warehouse was last rebuilt.";
        setMessages(p => [...p, { role:"assistant", content:`📊 Metabase sync: ${sb.metrics||0} metrics, ${sb.days||0} days refreshed (through ${sc.through||"?"}).\nWarehouse built ${built}.\n${verdict}` }]);
      }
      await loadWhStatus();
      const { data: d1Raw, error: e1 } = await invokeFunction("sheets-daily-sync", { body: {} });
      const d1 = e1 ? { error: e1.message } : (d1Raw || {});
      const { data: d2Raw, error: e2 } = await invokeFunction("sheets-sync", { body: {} });
      const d2 = e2 ? { error: e2.message } : (d2Raw || {});
      await loadData();
      if (d1.error) {
        setMessages(p => [...p, { role:"assistant", content:`⚠️ Daily sync error: ${d1.error}` }]);
      } else if (d1.rows_upserted > 0) {
        setMessages(p => [...p, { role:"assistant", content:`📊 Daily sync complete! ${d1.rows_upserted} rows.\n\nMatched cols:\n${d1.matched_cols?.join("\n")||"none"}\n\nUnmatched headers:\n${d1.unmatched_headers?.join("\n")||"none"}` }]);
      } else {
        setMessages(p => [...p, { role:"assistant", content:`📊 Daily sync: ${d1.rows_upserted||0} rows imported.\n\nMatched cols: ${d1.matched_cols?.join(" | ")||"none"}\n\nAll unmatched headers (full list):\n${d1.unmatched_headers?.join("\n")||"none"}\n\nRPC error: ${d1.rpc_error||"none"}` }]);
      }
      if (d2.success) setMessages(p => [...p, { role:"assistant", content:`✅ Monthly sync: ${d2.rowsUpserted} rows` }]);
      await loadHealth();
    } catch(e) {
      setMessages(p => [...p, { role:"assistant", content:`❌ Sync failed: ${e}` }]);
    }
    setSyncing(false);
  };

  const sendMessage = async (question) => {
    if (!question?.trim()) return;
    const userMsg = { role:"user", content:question };
    setMessages(p => [...p, userMsg]);
    setInput("");
    setAiLoading(true);

    try {
      // Build context from loaded daily data
      const chatContext = Object.entries(daily).map(([key, rows]) => {
        const meta = METRIC_META[key];
        const v = rows[0]?.value;
        const avg7 = rows.slice(0,7).reduce((s,r)=>s+r.value,0) / Math.min(7, rows.length);
        return `${meta?.label||key}: latest=${fmtVal(v, meta?.unit||"#", false)} (${rows[0]?.date}), 7d avg=${fmtVal(Math.round(avg7), meta?.unit||"#", false)}`;
      }).join("\n");

      const { data, error: invokeErr } = await invokeFunction("scoreboard-chat", {
        body: {
          question,
          context: chatContext,
          messages: messages.slice(-10).map(m => ({ role:m.role, content:m.content })),
        },
      });
      if (invokeErr) {
        setMessages(p => [...p, { role:"assistant", content:`Error: ${invokeErr.message}` }]);
      } else {
        setMessages(p => [...p, { role:"assistant", content:data?.text || data?.error || "(no response)", chart:data?.chart }]);
      }
    } catch(e) {
      setMessages(p => [...p, { role:"assistant", content:`Error: ${e}` }]);
    }
    setAiLoading(false);
  };

  const yr = new Date().getFullYear();
  const curMonth = new Date().getMonth() + 1;

  // Build KPI data from monthly
  const getMonthVal = (key, month) => monthly[key]?.monthly?.find(r => r.month === month)?.actual;
  const revCur = getMonthVal("revenue", curMonth);
  const revPrev = getMonthVal("revenue", curMonth-1);
  const netCur = getMonthVal("net_dollars", curMonth);
  const netPrev = getMonthVal("net_dollars", curMonth-1);
  const adsCur = getMonthVal("adspend", curMonth);
  const adsPrev = getMonthVal("adspend", curMonth-1);
  const roasCur = revCur && adsCur ? revCur / adsCur : null;
  const roasPrev = revPrev && adsPrev ? revPrev / adsPrev : null;
  const marginCur = revCur && netCur ? (netCur/revCur)*100 : null;
  const marginPrev = revPrev && netPrev ? (netPrev/revPrev)*100 : null;

  // YTD totals
  const ytdRev = monthly["revenue"]?.monthly?.filter(r=>r.month<=curMonth).reduce((s,r)=>s+(r.actual||0),0);
  const ytdNet = monthly["net_dollars"]?.monthly?.filter(r=>r.month<=curMonth).reduce((s,r)=>s+(r.actual||0),0);
  const ytdAds = monthly["adspend"]?.monthly?.filter(r=>r.month<=curMonth).reduce((s,r)=>s+(r.actual||0),0);

  // Spark data for KPIs
  const revSpark = monthly["revenue"]?.monthly?.filter(r=>r.month<=curMonth).map(r=>({value:r.actual||0})) || [];
  const netSpark = monthly["net_dollars"]?.monthly?.filter(r=>r.month<=curMonth).map(r=>({value:r.actual||0})) || [];
  const adsSpark = monthly["adspend"]?.monthly?.filter(r=>r.month<=curMonth).map(r=>({value:r.actual||0})) || [];

  if (loading) return (
    <div style={{ display:"flex", height:"100%", alignItems:"center", justifyContent:"center", flexDirection:"column", gap:12, color:T.text3 }}>
      <div style={{ width:36, height:36, borderRadius:"50%", border:`3px solid ${T.border}`, borderTopColor:T.accent, animation:"spin 0.8s linear infinite" }} />
      <span style={{ fontSize:13 }}>Loading scoreboard…</span>
    </div>
  );

  const hasData = Object.keys(monthly).length > 0 || Object.keys(daily).length > 0;

  return (
    <div style={{ display:"flex", height:"100%", overflow:"hidden", flexDirection:"column" }}>
      {/* Header */}
      <div style={{ padding:"16px 24px", borderBottom:`1px solid ${T.border}`, flexShrink:0, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
        <div>
          <h2 style={{ fontSize:18, fontWeight:700, margin:0 }}>Daily Scoreboard</h2>
          <div style={{ fontSize:12, color:T.text3, marginTop:2 }}>Earth Breeze Hydrogen · {yr}</div>
        </div>
        <div style={{ display:"flex", gap:8, alignItems:"center" }}>
          {/* Tab selector */}
          <div style={{ display:"flex", background:T.surface2, border:`1px solid ${T.border}`, borderRadius:6, overflow:"hidden" }}>
            {[["overview","Overview"],["monthly","Monthly"],["daily","Daily"],["channels","Channels"],["shopify","🛒 Shopify SKUs"],["chat","🤖 AI Chat"]].map(([k,l]) => (
              <button key={k} onClick={()=>setActiveTab(k)} style={{ padding:"5px 12px", fontSize:12, fontWeight:600, border:"none", cursor:"pointer", background:activeTab===k?T.accent:"transparent", color:activeTab===k?"#fff":T.text3, transition:"all 0.12s" }}>{l}</button>
            ))}
          </div>
          <button onClick={syncSheet} disabled={syncing} style={{ padding:"6px 14px", fontSize:12, fontWeight:600, background:syncing?T.surface2:T.accentDim, color:T.accent, border:`1px solid ${T.accent}40`, borderRadius:6, cursor:syncing?"wait":"pointer", opacity:syncing?0.6:1 }}>
            {syncing?"Syncing…":"↻ Sync"}
          </button>
          {Math.max(health.length - resolvedCount, 0) > 0 && (
            <button onClick={() => (remapOpen ? setRemapOpen(false) : loadSuggestions())}
              style={{ padding:"6px 14px", fontSize:12, fontWeight:600, background:"rgba(251,188,5,0.14)", color:"#b8860b", border:"1px solid rgba(251,188,5,0.45)", borderRadius:6, cursor:"pointer" }}>
              ⚠ {Math.max(health.length - resolvedCount, 0)} metric{Math.max(health.length - resolvedCount, 0)===1?"":"s"} not updating
            </button>
          )}
        </div>

      {remapOpen && (
        <div style={{ margin:"0 0 16px", border:`1px solid ${T.border}`, borderRadius:10, background:T.surface, overflow:"hidden" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, padding:"11px 14px", background:"rgba(251,188,5,0.10)", borderBottom:`1px solid ${T.border}` }}>
            <b style={{ fontSize:13, color:T.text }}>Sync health</b>
            <span style={{ fontSize:12, color:T.text2 }}>metrics whose sheet column stopped feeding Helm</span>
            <div style={{ flex:1 }} />
            <button onClick={loadSuggestions} disabled={remapLoading} style={{ padding:"5px 11px", fontSize:11.5, fontWeight:600, background:T.surface2, color:T.text2, border:`1px solid ${T.border}`, borderRadius:6, cursor:"pointer" }}>
              {remapLoading ? "Scanning sheet…" : "↻ Re-scan"}
            </button>
            <button onClick={() => setRemapOpen(false)} style={{ padding:"5px 11px", fontSize:11.5, background:"none", color:T.text3, border:"none", cursor:"pointer" }}>Close</button>
          </div>

          <div style={{ padding:14, maxHeight:"58vh", overflowY:"auto", WebkitOverflowScrolling:"touch" }}>
            {remapLoading && <div style={{ fontSize:13, color:T.text3, padding:"14px 0" }}>Reading the live sheet and matching column names…</div>}
            {remap?.error && <div style={{ fontSize:13, color:"#e5484d" }}>Could not scan the sheet: {remap.error}</div>}

            {!remapLoading && resolvedCount > 0 && (
              <div style={{ fontSize:12, color:"#34a853", fontWeight:600, marginBottom:10 }}>
                ✓ {resolvedCount} metric{resolvedCount===1?"":"s"} mapped. {resolvedCount===1?"It":"They"} will repopulate on the next sync - if the mapping is wrong {resolvedCount===1?"it":"they"} will reappear here.
              </div>
            )}
            {!remapLoading && visibleStale.map(m => (
              <div key={m.metric_key} style={{ border:`1px solid ${T.border}`, borderRadius:9, padding:"12px 14px", marginBottom:10, background:T.surface2 }}>
                <div style={{ display:"flex", alignItems:"center", gap:9, flexWrap:"wrap" }}>
                  <b style={{ fontSize:13, color:T.text }}>{m.metric_label || m.metric_key}</b>
                  <span style={{ fontSize:10.5, fontWeight:700, padding:"1px 8px", borderRadius:99,
                    background: m.status==="column_missing" ? "rgba(229,72,77,0.14)" : "rgba(251,188,5,0.16)",
                    color: m.status==="column_missing" ? "#e5484d" : "#b8860b" }}>
                    {m.status==="column_missing" ? "column not found" : "source empty"}
                  </span>
                  <span style={{ fontSize:11.5, color:T.text3 }}>last data {m.last_date} · {m.days_behind} days behind</span>
                  {m.current_mapping && <span style={{ fontSize:11.5, color:"#34a853", fontWeight:600 }}>→ mapped to “{m.current_mapping}”</span>}
                </div>
                <div style={{ fontSize:12, color:T.text2, marginTop:6, lineHeight:1.5 }}>{m.diagnosis}</div>

                {m.status === "column_missing" && m.suggestions?.length > 0 && (
                  <div style={{ marginTop:10 }}>
                    <div style={{ fontSize:10.5, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:"0.05em", marginBottom:6 }}>Suggested columns</div>
                    {m.suggestions.map(sg => (
                      <div key={sg.header} style={{ display:"flex", alignItems:"center", gap:10, padding:"7px 10px", background:T.surface, border:`1px solid ${sg.header===m.recommended ? T.accent : T.border}`, borderRadius:7, marginBottom:6, flexWrap:"wrap" }}>
                        <div style={{ minWidth:210 }}>
                          <div style={{ fontSize:12.5, fontWeight:600, color:T.text }}>{sg.header}</div>
                          <div style={{ fontSize:11, color:T.text3 }}>col {sg.column}</div>
                        </div>
                        <span style={{ fontSize:11, fontWeight:700, color: sg.confidence>=60?"#34a853":sg.confidence>=40?"#b8860b":T.text3 }}>{sg.confidence}% match</span>
                        <span style={{ fontSize:11, color: sg.has_recent_data?"#34a853":"#e5484d" }}>
                          {sg.has_recent_data ? `${sg.recent_days_with_data}/7 recent days have data` : "no recent data"}
                        </span>
                        <span style={{ fontSize:11, color:T.text3, fontFamily:"monospace" }}>
                          {sg.samples?.slice(0,3).map(v => v.raw ?? "—").join("  ")}
                        </span>
                        <div style={{ flex:1 }} />
                        {sg.header===m.recommended && <span style={{ fontSize:10.5, fontWeight:700, color:T.accent }}>recommended</span>}
                        <button onClick={() => approveMapping(m.metric_key, sg.header)} disabled={!!approving}
                          style={{ padding:"5px 12px", fontSize:11.5, fontWeight:600, background: sg.has_recent_data ? T.accent : T.surface2, color: sg.has_recent_data ? "#fff" : T.text3, border: sg.has_recent_data ? "none" : `1px solid ${T.border}`, borderRadius:6, cursor:"pointer" }}>
                          {approving===m.metric_key+sg.header ? "Saving…" : "Use this column"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {m.status === "column_missing" && !m.suggestions?.length && (
                  <div style={{ fontSize:12, color:T.text3, marginTop:8 }}>No plausible replacement column found in the sheet. The metric may have been retired.</div>
                )}
              </div>
            ))}

            {!remapLoading && remap && visibleStale.length === 0 && (
              <div style={{ fontSize:13, color:"#34a853" }}>
                {resolvedCount > 0 ? "Nothing left to review." : "Every metric is current."}
              </div>
            )}
          </div>
        </div>
      )}
      </div>

      {/* Content */}
      <div style={{ flex:1, overflow:"auto", padding:"20px 24px" }}>

        {/* No data state */}
        {!hasData && activeTab !== "chat" && (
          <div style={{ textAlign:"center", padding:"60px 0", color:T.text3 }}>
            <div style={{ fontSize:40, marginBottom:12 }}>📊</div>
            <div style={{ fontSize:16, fontWeight:600, marginBottom:8 }}>No scoreboard data yet</div>
            <div style={{ fontSize:13, marginBottom:24 }}>Click "↻ Sync" to pull data from the Google Sheet</div>
            <button onClick={syncSheet} disabled={syncing} style={{ padding:"10px 24px", fontSize:13, fontWeight:700, background:T.accent, color:"#fff", border:"none", borderRadius:8, cursor:"pointer" }}>
              {syncing?"Syncing…":"↻ Sync Now"}
            </button>
          </div>
        )}

        {/* Overview tab */}
        {activeTab === "overview" && (
          (() => {
            // Pull latest day and previous day from daily data
            const latest = daily["revenue"]?.[0];
            const latestDate = latest?.date || "-";
            const getDayVal = (key, offset=0) => daily[key]?.[offset]?.value ?? null;
            const getDayChange = (key) => {
              const cur = getDayVal(key, 0), prev = getDayVal(key, 1);
              return cur != null && prev != null && prev !== 0 ? ((cur-prev)/Math.abs(prev))*100 : null;
            };
            const get7d = (key) => (daily[key]||[]).slice(0,7).reverse();
            const sum7d = (key) => (daily[key]||[]).slice(0,7).reduce((s,r)=>s+r.value,0);

            // Staleness guardrail: flag any metric that has stopped updating while
            // the rest of the scoreboard moves on (e.g. its source column was removed
            // from the sheet). A metric is "stale" only if it normally updates ~daily
            // (recent internal gap <= 2d) but now lags the freshest metric by > 3 days -
            // so naturally weekly/monthly-cadence metrics are not flagged.
            const STALE_DAYS = 3;
            const STALE_MAX_DAYS = 60; // beyond this, a metric is discontinued/dormant, not a fresh break worth flagging
            const refLatest = Object.values(daily).map(rows => rows?.[0]?.date).filter(Boolean).sort().reverse()[0] || null;
            const dayGap = (d) => (d && refLatest) ? Math.round((new Date(refLatest) - new Date(d)) / 86400000) : 0;
            const metricLatest = (key) => daily[key]?.[0]?.date || null;
            const recentInternalGap = (key) => {
              const rows = daily[key] || [];
              if (rows.length < 2) return Infinity;
              return Math.round((new Date(rows[0].date) - new Date(rows[1].date)) / 86400000);
            };
            const isStale = (key) => {
              const rows = daily[key] || [];
              if (rows.length < 5) return false;
              if (recentInternalGap(key) > 2) return false;
              const gap = dayGap(metricLatest(key));
              return gap > STALE_DAYS && gap <= STALE_MAX_DAYS;
            };
            const staleMetrics = Object.keys(daily)
              .filter(isStale)
              .map(k => ({ key:k, date: metricLatest(k), gap: dayGap(metricLatest(k)), label: (METRIC_META[k]?.label || k) }))
              .sort((a,b) => b.gap - a.gap);

            // All available metrics. Source of truth is sheets-daily-sync
            // METRIC_MAP - every metric_key emitted there should appear here.
            // The Net $ color is dynamic (green when positive, red when negative);
            // everything else uses a category-based color.
            const ALL_METRICS = SCOREBOARD_METRICS_CATALOG.map(m => ({
              ...m,
              color: m.key === "net_dollars" ? (getDayVal("net_dollars") >= 0 ? "#22c55e" : "#ef4444") : m.color,
            }));

            const DEFAULT_KEYS = ["revenue","ad_spend","net_dollars","traffic","blended_cvr","new_orders","net_daily_subs","daily_cancels"];

            // Use user cards if set, otherwise defaults
            const kpis = userCards ? userCards.map(uc => ({ key:uc.metric_key, label:uc.label, unit:uc.unit, color:uc.color })) : ALL_METRICS.filter(m => DEFAULT_KEYS.includes(m.key));

            const hasDaily = Object.keys(daily).length > 0;

            return (
              <div>
                {!hasDaily && (
                  <div style={{ textAlign:"center", padding:"60px 0", color:T.text3 }}>
                    <div style={{ fontSize:40, marginBottom:12 }}>📊</div>
                    <div style={{ fontSize:16, fontWeight:600, marginBottom:8 }}>No daily data yet</div>
                    <div style={{ fontSize:13, marginBottom:24 }}>Click "↻ Sync" to import data from the Google Sheet</div>
                    <button onClick={syncSheet} disabled={syncing} style={{ padding:"10px 24px", fontSize:13, fontWeight:700, background:T.accent, color:"#fff", border:"none", borderRadius:8, cursor:"pointer" }}>{syncing?"Syncing…":"↻ Sync Now"}</button>
                  </div>
                )}

                {hasDaily && (
                  <div>
                    {/* Date badge */}
                    <div style={{ fontSize:12, color:T.text3, marginBottom:16, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
                      <span style={{ background:T.accentDim, color:T.accent, padding:"2px 10px", borderRadius:20, fontSize:11, fontWeight:700 }}>Latest: {latestDate}</span>
                      {whStatus && (() => {
                        const fmt = (t) => t ? new Date(t).toLocaleString([], { month:"short", day:"numeric", hour:"numeric", minute:"2-digit" }) : "?";
                        const ok = whStatus.complete === true && !whStatus.failed;
                        const tip = whStatus.failed ? "The last Metabase sync failed."
                          : whStatus.complete === false ? `The data team's table was last rebuilt ${fmt(whStatus.source_built_at)}, before ${whStatus.through_date} ended, so that day may be partial.`
                          : whStatus.complete === true ? `Rebuilt by the data team ${fmt(whStatus.source_built_at)}, after ${whStatus.through_date} ended.` : "Rebuild time unknown.";
                        return (
                          <span title={tip} style={{ marginLeft:8, padding:"2px 10px", borderRadius:20, fontSize:11, fontWeight:600,
                            background: ok ? "rgba(34,197,94,0.12)" : "rgba(251,188,5,0.14)", color: ok ? "#16a34a" : "#b8860b" }}>
                            {ok ? "✓" : "⚠"} Metabase · synced {fmt(whStatus.finished_at)}{whStatus.failed ? " · failed" : whStatus.complete === false ? ` · ${whStatus.through_date} may be partial` : whStatus.complete === true ? " · complete" : ""}
                          </span>
                        );
                      })()}
                      <span>·</span>
                      <span>{(daily["revenue"]||[]).length} days of data</span>
                      <span>·</span>
                      <span style={{ cursor:"pointer", color:T.accent, textDecoration:"underline" }} onClick={()=>setActiveTab("chat")}>Ask the AI →</span>
                    </div>

                    {/* Staleness guardrail banner */}
                    {staleMetrics.length > 0 && (
                      <div style={{ background:"rgba(245,158,11,0.08)", border:"1px solid rgba(245,158,11,0.35)", borderRadius:10, padding:"10px 14px", marginBottom:16, display:"flex", alignItems:"flex-start", gap:10 }}>
                        <span style={{ fontSize:15, lineHeight:1.2 }}>⚠️</span>
                        <div style={{ fontSize:12, color:T.text2, lineHeight:1.6 }}>
                          <span style={{ fontWeight:700, color:"#b45309" }}>{staleMetrics.length} metric{staleMetrics.length>1?"s":""} {staleMetrics.length>1?"have":"has"} stopped updating</span> while the rest of the scoreboard is current (latest data: {refLatest}). The value shown for {staleMetrics.length>1?"these":"this"} is the last one that synced - treat it as out of date until the source is fixed.
                          <div style={{ marginTop:6, display:"flex", flexWrap:"wrap", gap:6 }}>
                            {staleMetrics.slice(0,12).map(sm => (
                              <span key={sm.key} style={{ fontSize:11, fontWeight:600, color:"#92400e", background:"rgba(245,158,11,0.14)", border:"1px solid rgba(245,158,11,0.3)", borderRadius:5, padding:"2px 7px" }}>
                                {sm.label}: last {sm.date} ({sm.gap}d behind)
                              </span>
                            ))}
                            {staleMetrics.length > 12 && <span style={{ fontSize:11, color:T.text3 }}>+{staleMetrics.length-12} more</span>}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* AI Summary - manual only */}
                    {aiSummary ? (
                      <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:10, padding:"14px 18px", marginBottom:20 }}>
                        <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:8 }}>
                          <span style={{ fontSize:14 }}>🤖</span>
                          <span style={{ fontSize:12, fontWeight:700, color:T.text }}>AI Summary</span>
                          {aiSummary?.date && <span style={{ fontSize:11, color:T.text3 }}>- {aiSummary.date}</span>}
                          <button onClick={()=>fetchAiSummary(daily)} disabled={aiSummaryLoading}
                            style={{ marginLeft:"auto", fontSize:11, padding:"3px 10px", background:"none", border:`1px solid ${T.border}`, borderRadius:5, color:T.text3, cursor:"pointer", opacity:aiSummaryLoading?0.5:1 }}>
                            {aiSummaryLoading ? "..." : "↻ Refresh"}
                          </button>
                          <button onClick={()=>setAiSummary(null)}
                            style={{ fontSize:11, padding:"3px 8px", background:"none", border:"none", color:T.text3, cursor:"pointer" }}>✕</button>
                        </div>
                        <p style={{ fontSize:13, color:T.text2, lineHeight:1.7, margin:0 }}>{aiSummary.text}</p>
                      </div>
                    ) : (
                      <div style={{ display:"flex", gap:8, marginBottom:20, alignItems:"center" }}>
                        <button onClick={()=>fetchAiSummary(daily)} disabled={aiSummaryLoading}
                          style={{ display:"flex", alignItems:"center", gap:6, padding:"7px 14px", fontSize:12, fontWeight:600, background:T.surface2, border:`1px solid ${T.border}`, borderRadius:8, color:T.text2, cursor:"pointer" }}>
                          {aiSummaryLoading ? <><span>🤖</span> Generating summary...</> : <><span>🤖</span> Generate AI Summary</>}
                        </button>
                        <button onClick={()=>setShowCardCustomize(true)}
                          style={{ display:"flex", alignItems:"center", gap:5, padding:"7px 14px", fontSize:12, fontWeight:600, background:T.surface2, border:`1px solid ${T.border}`, borderRadius:8, color:T.text2, cursor:"pointer" }}>
                          ⚙ Customize Cards
                        </button>
                      </div>
                    )}

                    {/* KPI grid */}
                    <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(180px, 1fr))", gap:10, marginBottom:20 }}>
                      {kpis.map(({ key, label, unit, color }) => {
                        const v = getDayVal(key);
                        const chg = getDayChange(key);
                        const spark = get7d(key);
                        // isFlow: metric is summed across the period (rev, spend,
                        // counts). Rates / percentages / averages are NOT in this list -
                        // those are time-averaged or last-value. Sourced from
                        // SCOREBOARD_METRICS_CATALOG with unit "$" or "#".
                        const flowMetric = SCOREBOARD_METRICS_CATALOG.find(m => m.key === key);
                        const isFlow = flowMetric ? (flowMetric.unit === "$" || flowMetric.unit === "#") : false;

                        // Daily ARR = today × 365
                        const dailyArr = isFlow && v != null ? v * 365 : null;

                        // Monthly ARR = sum of this month's data ÷ days in month so far × 365
                        const curMonthRows = (daily[key]||[]).filter(r => r.date?.slice(0,7) === new Date().toISOString().slice(0,7));
                        const monthTotal = curMonthRows.reduce((s,r)=>s+r.value,0);
                        const monthDays = curMonthRows.length;
                        const monthlyArr = isFlow && monthDays > 0 ? (monthTotal / monthDays) * 365 : null;

                        // YTD ARR = sum of this year's data ÷ days elapsed × 365
                        const curYear = new Date().getFullYear().toString();
                        const ytdRows = (daily[key]||[]).filter(r => r.date?.startsWith(curYear));
                        const ytdTotal = ytdRows.reduce((s,r)=>s+r.value,0);
                        const ytdDays = ytdRows.length;
                        const ytdArr = isFlow && ytdDays > 0 ? (ytdTotal / ytdDays) * 365 : null;

                        return (
                          <div key={key} onClick={()=>{ setSelectedMetric(key); setActiveTab("daily"); }}
                            style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:10, padding:"12px 14px", cursor:"pointer" }}
                            onMouseEnter={e=>e.currentTarget.style.borderColor=color}
                            onMouseLeave={e=>e.currentTarget.style.borderColor=T.border}>
                            <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:4 }}>
                              <span style={{ fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:0.5 }}>{label}</span>
                              {isStale(key) && (
                                <span title={`Last updated ${metricLatest(key)} - ${dayGap(metricLatest(key))} days behind the rest of the scoreboard`}
                                  style={{ fontSize:8, fontWeight:800, color:"#f59e0b", background:"rgba(245,158,11,0.12)", border:"1px solid rgba(245,158,11,0.4)", borderRadius:4, padding:"1px 5px", textTransform:"uppercase", letterSpacing:0.3, whiteSpace:"nowrap" }}>
                                  ⚠ Stale
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize:22, fontWeight:800, color: v==null ? T.text3 : (v<0 ? "#ef4444" : color), lineHeight:1, marginBottom:4 }}>
                              {fmtVal(v, unit, true)}
                            </div>
                            {chg != null && (
                              <div style={{ fontSize:10, fontWeight:600, color:chg>0?"#22c55e":"#ef4444", marginBottom:6 }}>
                                {chg>0?"▲":"▼"} {Math.abs(chg).toFixed(1)}% vs prev day
                              </div>
                            )}
                            {isFlow && (dailyArr != null || monthlyArr != null || ytdArr != null) && (
                              <div style={{ borderTop:`1px solid ${T.border}`, paddingTop:6, marginTop:2, display:"flex", flexDirection:"column", gap:2 }}>
                                {dailyArr != null && (
                                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                                    <span style={{ fontSize:9, color:T.text3, fontWeight:600, textTransform:"uppercase" }}>{unit === "$" ? "Day ARR" : "Day Ann."}</span>
                                    <span style={{ fontSize:10, fontWeight:700, color:dailyArr<0?"#ef4444":T.text2 }}>{fmtVal(dailyArr, unit, true)}</span>
                                  </div>
                                )}
                                {monthlyArr != null && (
                                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                                    <span style={{ fontSize:9, color:T.text3, fontWeight:600, textTransform:"uppercase" }}>{unit === "$" ? "Mo ARR" : "Mo Ann."}</span>
                                    <span style={{ fontSize:10, fontWeight:700, color:monthlyArr<0?"#ef4444":T.text2 }}>{fmtVal(monthlyArr, unit, true)}</span>
                                  </div>
                                )}
                                {ytdArr != null && (
                                  <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                                    <span style={{ fontSize:9, color:T.text3, fontWeight:600, textTransform:"uppercase" }}>{unit === "$" ? "YTD ARR" : "YTD Ann."}</span>
                                    <span style={{ fontSize:10, fontWeight:700, color:ytdArr<0?"#ef4444":color }}>{fmtVal(ytdArr, unit, true)}</span>
                                  </div>
                                )}
                              </div>
                            )}
                            {spark.length > 1 && (
                              <div style={{ height:28, marginTop:6 }}>
                                <LineChart data={spark} color={v<0?"#ef4444":color} height={28} showArea={false} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Two-column section: 7-day revenue trend + subscription health */}
                    <div style={{ display:"grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap:12, marginBottom:12 }}>
                      {/* Revenue 7-day trend */}
                      <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:10, padding:16 }}>
                        <div style={{ fontSize:13, fontWeight:700, marginBottom:4 }}>Revenue - Last 7 Days</div>
                        <div style={{ fontSize:22, fontWeight:800, color:"#22c55e", marginBottom:8 }}>{fmt$(sum7d("revenue"))}</div>
                        <div style={{ height:80 }}>
                          <BarChart data={get7d("revenue")} color="#22c55e" height={80} />
                        </div>
                        <div style={{ display:"flex", justifyContent:"space-between", marginTop:6 }}>
                          {get7d("revenue").map(r => (
                            <div key={r.date} style={{ fontSize:8, color:T.text3, textAlign:"center" }}>{r.label?.slice(3)}</div>
                          ))}
                        </div>
                      </div>

                      {/* Subscription health */}
                      <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:10, padding:16 }}>
                        <div style={{ fontSize:13, fontWeight:700, marginBottom:12 }}>Subscription Health - Today</div>
                        {[
                          { key:"new_gwp_subs",   label:"New GWP Subs",    color:"#22c55e" },
                          { key:"daily_cancels",  label:"Cancels",         color:"#ef4444" },
                          { key:"net_daily_subs", label:"Net Daily Subs",  color:"#4f7fff" },
                          { key:"sub_rate",       label:"Sub Rate %",      color:"#8b5cf6" },
                        ].map(({ key, label, color }) => {
                          const v = getDayVal(key);
                          const meta = METRIC_META[key];
                          return (
                            <div key={key} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"5px 0", borderBottom:`1px solid ${T.border}` }}>
                              <span style={{ fontSize:12, color:T.text2 }}>{label}</span>
                              <span style={{ fontSize:13, fontWeight:700, color: v==null?T.text3 : (key==="daily_cancels"&&v>0?"#ef4444":color) }}>
                                {fmtVal(v, meta?.unit||"#", false)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Ad spend breakdown row */}
                    <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:10, padding:16 }}>
                      <div style={{ fontSize:13, fontWeight:700, marginBottom:12 }}>Acquisition - Today</div>
                      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit, minmax(120px,1fr))", gap:12 }}>
                        {[
                          { key:"ad_spend",  label:"Total Ad Spend", unit:"$" },
                          { key:"cpa",       label:"CPA",            unit:"$" },
                          { key:"dtc_cac",   label:"DTC CAC",        unit:"$" },
                          { key:"x_cac",     label:"X-CAC",          unit:"$" },
                          { key:"nc_aov",    label:"NC AOV",         unit:"$" },
                          { key:"traffic",   label:"Sessions",       unit:"#" },
                          { key:"blended_cvr", label:"Blended CVR",  unit:"%" },
                        ].map(({ key, label, unit }) => {
                          const v = getDayVal(key);
                          return (
                            <div key={key}>
                              <div style={{ fontSize:10, fontWeight:600, color:T.text3, textTransform:"uppercase", marginBottom:2 }}>{label}</div>
                              <div style={{ fontSize:16, fontWeight:700, color:v==null?T.text3:T.text }}>{fmtVal(v, unit, false)}</div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        )}

        {/* Monthly tab */}
        {activeTab === "monthly" && (() => {
          const isCurrentYear = selectedYear === new Date().getFullYear();
          const agg = buildMonthlyAgg(daily, selectedYear);
          // For current year: show 1..curMonth. For past years: show all 12.
          const allMonths = isCurrentYear ? Array.from({length: curMonth}, (_, i) => i + 1) : Array.from({length: 12}, (_, i) => i + 1);
          // Filter to only months that have ANY data (daily agg or financial monthly)
          const mData = selectedYear === yr ? monthly : monthlyPrev;
          const monthsWithData = new Set();
          for (const m of allMonths) {
            // Check daily agg
            for (const key of Object.keys(agg)) {
              if (agg[key]?.months[m]) { monthsWithData.add(m); break; }
            }
            // Check financial monthly
            for (const finKey of Object.keys(mData)) {
              if (mData[finKey]?.monthly?.some(r => r.month === m && r.actual != null)) { monthsWithData.add(m); break; }
            }
          }
          const months = allMonths; // Show all months, empty ones will show "-"
          const hasDailyData = Object.keys(daily).length > 0;

          // Available years from daily data
          const availableYears = [...new Set(Object.values(daily).flat().map(r => r.date?.slice(0,4)).filter(Boolean))].sort().reverse();

          // Group metrics for display
          const GROUPS = [
            { label: "💰 Revenue", keys: ["revenue","amazon_revenue","comp_yago","net_dollars"] },
            { label: "📣 Advertising", keys: ["ad_spend","cpa","dtc_cac","x_cac","gwp_cpa","nc_aov","opex_pct_rev"] },
            { label: "🛒 Orders", keys: ["total_orders","new_orders","amazon_total_orders","units_shipped"] },
            { label: "👥 Customers & Traffic", keys: ["dtc_new_customers","amz_new_customers","traffic","blended_cvr"] },
            { label: "🔁 Subscriptions", keys: ["new_gwp_subs","new_shopify_subs","daily_cancels","net_daily_subs","amz_net_subs","sub_rate","upsell_take_rate"] },
          ];

          // Which keys to SUM vs AVG for monthly display
          const AVG_KEYS = new Set(["blended_cvr","sub_rate","upsell_take_rate","comp_yago","cpa","dtc_cac","x_cac","gwp_cpa","nc_aov","opex_pct_rev","roas"]);

          const getMonthVal = (key, month) => {
            // First try aggregated daily data
            const m = agg[key]?.months[month];
            if (m) return AVG_KEYS.has(key) ? m.avg : m.total;
            // Fallback: check okr_financial_monthly data for this key/month
            const mData = selectedYear === yr ? monthly : monthlyPrev;
            // Map daily keys to financial metric keys
            const keyMap = { revenue: "revenue", net_dollars: "net_dollars", ad_spend: "adspend" };
            const finKey = keyMap[key];
            if (finKey) {
              const val = mData[finKey]?.monthly?.find(r => r.month === month)?.actual;
              if (val != null) return Number(val);
            }
            return null;
          };

          const thStyle = { padding:"8px 10px", textAlign:"right", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", whiteSpace:"nowrap" };
          const tdStyle = (isCur) => ({ padding:"7px 10px", textAlign:"right", fontSize:12, fontWeight:isCur?700:400 });

          if (!hasDailyData) return (
            <div style={{ textAlign:"center", padding:"60px 0", color:T.text3 }}>
              <div style={{ fontSize:13 }}>No data yet - click ↻ Sync</div>
            </div>
          );

          return (
            <div>
              {/* Year selector */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: T.text3, textTransform: "uppercase", letterSpacing: "0.05em" }}>Year:</span>
                {availableYears.map(y => (
                  <button key={y} onClick={() => setSelectedYear(Number(y))}
                    style={{ padding: "4px 14px", borderRadius: 6, fontSize: 12, fontWeight: selectedYear === Number(y) ? 700 : 400,
                      background: selectedYear === Number(y) ? T.accent : T.surface3,
                      color: selectedYear === Number(y) ? "#fff" : T.text2,
                      border: "none", cursor: "pointer" }}>
                    {y}
                  </button>
                ))}
              </div>
              {GROUPS.map(group => {
                const groupKeys = group.keys.filter(k => agg[k]);
                if (!groupKeys.length) return null;
                return (
                  <div key={group.label} style={{ marginBottom:28 }}>
                    <div style={{ fontSize:13, fontWeight:700, color:T.text, marginBottom:8, paddingBottom:6, borderBottom:`2px solid ${T.border}` }}>
                      {group.label}
                    </div>
                    <div style={{ overflowX:"auto" }}>
                      <table style={{ width:"100%", borderCollapse:"collapse", minWidth:500 }}>
                        <thead>
                          <tr style={{ borderBottom:`1px solid ${T.border}` }}>
                            <th style={{ padding:"6px 10px", textAlign:"left", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", minWidth:180 }}>Metric</th>
                            {months.map(m => (
                              <th key={m} style={{ ...thStyle, color: m===curMonth ? T.accent : T.text3 }}>
                                {MONTH_NAMES[m-1]}
              {m===curMonth && <span style={{ display:"block", fontSize:8, fontWeight:400, color:T.text3 }}>MTD</span>}
                              </th>
                            ))}
                            <th style={{ ...thStyle, color: T.accent }}>YTD</th>
                            <th style={{ padding:"6px 10px", textAlign:"center", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", width:70 }}>Trend</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupKeys.map((key, idx) => {
                            const meta = METRIC_META[key] || { label: key, unit: "#", color: T.accent };
                            const monthVals = months.map(m => getMonthVal(key, m));
                            const ytd = AVG_KEYS.has(key)
                              ? (monthVals.filter(v=>v!=null).reduce((s,v)=>s+v,0) / monthVals.filter(v=>v!=null).length) || 0
                              : monthVals.filter(v=>v!=null).reduce((s,v)=>s+v,0);
                            const sparkData = monthVals.filter(v=>v!=null).map(v=>({value:v}));
                            return (
                              <tr key={key} style={{ borderBottom:`1px solid ${T.border}`, background: idx%2===0 ? "transparent" : T.surface2+"30" }}
                                onMouseEnter={e=>e.currentTarget.style.background=T.accentDim+"20"}
                                onMouseLeave={e=>e.currentTarget.style.background=idx%2===0?"transparent":T.surface2+"30"}>
                                <td style={{ padding:"7px 10px", fontSize:12, fontWeight:600, color:T.text }}>
                                  <span style={{ display:"inline-block", width:8, height:8, borderRadius:"50%", background:meta.color, marginRight:6 }} />
                                  {meta.label}
                                </td>
                                {months.map((m, mi) => {
                                  const v = monthVals[mi];
                                  const prev = mi > 0 ? monthVals[mi-1] : null;
                                  const chg = v!=null && prev!=null && prev!==0 ? ((v-prev)/Math.abs(prev))*100 : null;
                                  return (
                                    <td key={m} style={{ ...tdStyle(m===curMonth), color: v==null ? T.text3 : v<0 ? "#ef4444" : T.text }}>
                                      <div>{v!=null ? fmtVal(v, meta.unit, true) : "-"}</div>
                                      {chg!=null && <div style={{ fontSize:9, color:chg>0?"#22c55e":"#ef4444", fontWeight:400 }}>{chg>0?"▲":"▼"}{Math.abs(chg).toFixed(1)}%</div>}
                                    </td>
                                  );
                                })}
                                <td style={{ ...tdStyle(true), color: ytd<0?"#ef4444":meta.color }}>
                                  {fmtVal(ytd, meta.unit, true)}
                                </td>
                                <td style={{ padding:"7px 10px" }}>
                                  {sparkData.length > 1 && <LineChart data={sparkData} color={ytd<0?"#ef4444":meta.color} height={28} showArea={false} />}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}

              <div style={{ fontSize:11, color:T.text3, marginTop:8 }}>
                * Percentage metrics (CVR, Sub Rate, CAC, CPA, OPEX %) show monthly averages. Revenue, orders, subs show monthly totals. MTD = month to date ({agg["revenue"]?.months[curMonth]?.days||0} days).
              </div>
            </div>
          );
        })()}

        {/* Daily tab */}
        {activeTab === "daily" && (
          <div>
            {Object.keys(daily).length === 0 ? (
              <div style={{ textAlign:"center", padding:"40px 0", color:T.text3 }}>
                <div style={{ fontSize:32, marginBottom:8 }}>📅</div>
                <div style={{ fontSize:14, fontWeight:600, marginBottom:4 }}>No daily data yet</div>
                <div style={{ fontSize:12, marginBottom:16 }}>Click "↻ Sync" to import daily data from the Google Sheet</div>
                <button onClick={syncSheet} style={{ padding:"8px 20px", fontSize:12, fontWeight:600, background:T.accent, color:"#fff", border:"none", borderRadius:7, cursor:"pointer" }}>Sync Now</button>
              </div>
            ) : (
              <div>
                {/* Sub-tab toggle: Cards vs Table */}
                <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:16 }}>
                  {[["cards","📊 Cards"],["table","📋 Table"]].map(([k,l])=>(
                    <button key={k} onClick={()=>setDailyView(k)} style={{ padding:"5px 14px", fontSize:12, fontWeight:600, borderRadius:6, border:`1px solid ${dailyView===k?T.accent:T.border}`, background:dailyView===k?T.accentDim:"transparent", color:dailyView===k?T.accent:T.text3, cursor:"pointer" }}>{l}</button>
                  ))}
                </div>

                {dailyView === "cards" && (<>
                <div style={{ display:"flex", gap:8, marginBottom:20, flexWrap:"wrap" }}>
                  {Object.entries(
                    Object.keys(daily).reduce((groups, k) => {
                      const g = (METRIC_META[k]?.group) || "Other";
                      if (!groups[g]) groups[g] = [];
                      groups[g].push(k);
                      return groups;
                    }, {})
                  ).map(([group, keys]) => (
                    <div key={group} style={{ display:"flex", flexWrap:"wrap", gap:4, alignItems:"center" }}>
                      <span style={{ fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:0.5, marginRight:2 }}>{group}</span>
                      {keys.map(k => (
                        <button key={k} onClick={()=>setSelectedMetric(k)} style={{ padding:"4px 10px", fontSize:11, fontWeight:600, borderRadius:5, border:"none", cursor:"pointer", background:selectedMetric===k?(METRIC_META[k]?.color||T.accent):T.surface2, color:selectedMetric===k?"#fff":T.text3 }}>
                          {METRIC_META[k]?.label || daily[k]?.[0]?.metric_label || k}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
                {selectedMetric && daily[selectedMetric] && (
                  <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:12, padding:20 }}>
                    <div style={{ fontSize:14, fontWeight:700, marginBottom:16 }}>
                      {daily[selectedMetric]?.[0]?.metric_label} - Daily
                      <span style={{ fontSize:11, color:T.text3, marginLeft:8, fontWeight:400 }}>{daily[selectedMetric]?.length} days</span>
                    </div>
                    <div style={{ height:120, marginBottom:12 }}>
                      <BarChart data={[...daily[selectedMetric]].reverse()} color={METRIC_META[selectedMetric]?.color||T.accent} height={120} />
                    </div>
                    <table style={{ width:"100%", borderCollapse:"collapse" }}>
                      <thead><tr style={{ borderBottom:`1px solid ${T.border}` }}>
                        <th style={{ padding:"6px 8px", textAlign:"left", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase" }}>Date</th>
                        <th style={{ padding:"6px 8px", textAlign:"right", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase" }}>Value</th>
                        <th style={{ padding:"6px 8px", textAlign:"right", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase" }}>vs Prev Day</th>
                      </tr></thead>
                      <tbody>
                        {daily[selectedMetric]?.slice(0,20).map((row, i, arr) => {
                          const prev = arr[i+1]?.value;
                          const change = prev ? ((row.value-prev)/Math.abs(prev))*100 : null;
                          return (
                            <tr key={row.date} style={{ borderBottom:`1px solid ${T.border}` }}>
                              <td style={{ padding:"6px 8px", fontSize:12, color:T.text2 }}>{row.date}</td>
                              <td style={{ padding:"6px 8px", textAlign:"right", fontSize:12, fontWeight:500, color:row.value<0?"#ef4444":T.text }}>{fmtVal(row.value, METRIC_META[selectedMetric]?.unit||"$")}</td>
                              <td style={{ padding:"6px 8px", textAlign:"right", fontSize:11, color:change>0?"#22c55e":change<0?"#ef4444":T.text3 }}>{change!=null?`${change>0?"▲":"▼"}${Math.abs(change).toFixed(1)}%`:"-"}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                </>)}

                {dailyView === "table" && (() => {
                  // Build all unique dates (newest first)
                  const allDates = [...new Set(Object.values(daily).flat().map(r => r.date))].sort().reverse();
                  // Get ordered metric keys by group
                  const metricKeys = Object.keys(daily).sort((a, b) => {
                    const ga = METRIC_META[a]?.group || "ZZZ", gb = METRIC_META[b]?.group || "ZZZ";
                    if (ga !== gb) return ga.localeCompare(gb);
                    return (METRIC_META[a]?.label || a).localeCompare(METRIC_META[b]?.label || b);
                  });
                  // Build lookup: { metric_key: { date: value } }
                  const lookup = {};
                  for (const [key, rows] of Object.entries(daily)) {
                    lookup[key] = {};
                    for (const r of rows) lookup[key][r.date] = r.value;
                  }
                  // Pagination
                  const pageSize = 30;
                  const totalPages = Math.ceil(allDates.length / pageSize);
                  const pageDates = allDates.slice(tableViewPage * pageSize, (tableViewPage + 1) * pageSize);

                  return (
                    <div style={{ background:T.surface, border:`1px solid ${T.border}`, borderRadius:12, overflow:"hidden" }}>
                      <div style={{ overflow:"auto", maxHeight:"calc(100vh - 260px)" }}>
                        <table style={{ borderCollapse:"collapse", fontSize:11, width:"max-content", minWidth:"100%" }}>
                          <thead>
                            <tr style={{ position:"sticky", top:0, zIndex:2, background:T.surface }}>
                              <th style={{ padding:"8px 12px", textAlign:"left", fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", borderBottom:`2px solid ${T.border}`, position:"sticky", left:0, background:T.surface, zIndex:3, minWidth:90 }}>Date</th>
                              {metricKeys.map(k => (
                                <th key={k} style={{ padding:"8px 10px", textAlign:"right", fontSize:9, fontWeight:700, color:METRIC_META[k]?.color||T.text3, textTransform:"uppercase", borderBottom:`2px solid ${T.border}`, whiteSpace:"nowrap", minWidth:80 }}>
                                  {METRIC_META[k]?.label || k}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {pageDates.map((date, di) => {
                              const isWeekend = [0,6].includes(new Date(date+"T12:00:00").getDay());
                              const d = new Date(date+"T12:00:00");
                              const dateLabel = d.toLocaleDateString("en-US", { weekday:"short", month:"short", day:"numeric" });
                              return (
                                <tr key={date} style={{ borderBottom:`1px solid ${T.border}`, background: isWeekend ? T.surface2 : "transparent" }}>
                                  <td style={{ padding:"6px 12px", fontSize:11, fontWeight:600, color:T.text2, whiteSpace:"nowrap", position:"sticky", left:0, background: isWeekend ? T.surface2 : T.surface, zIndex:1 }}>{dateLabel}</td>
                                  {metricKeys.map(k => {
                                    const v = lookup[k]?.[date];
                                    const unit = METRIC_META[k]?.unit || "$";
                                    return (
                                      <td key={k} style={{ padding:"6px 10px", textAlign:"right", fontSize:11, fontWeight:500, color: v == null ? T.border : v < 0 ? "#ef4444" : T.text, whiteSpace:"nowrap" }}>
                                        {v != null ? fmtVal(v, unit, false) : ""}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {totalPages > 1 && (
                        <div style={{ display:"flex", justifyContent:"center", alignItems:"center", gap:12, padding:"12px", borderTop:`1px solid ${T.border}` }}>
                          <button onClick={()=>setTableViewPage(p=>Math.max(0,p-1))} disabled={tableViewPage===0} style={{ padding:"4px 12px", fontSize:11, fontWeight:600, borderRadius:5, border:`1px solid ${T.border}`, background:"transparent", color:tableViewPage===0?T.text3:T.accent, cursor:tableViewPage===0?"default":"pointer" }}>← Prev</button>
                          <span style={{ fontSize:11, color:T.text3 }}>Page {tableViewPage+1} of {totalPages} · {allDates.length} days</span>
                          <button onClick={()=>setTableViewPage(p=>Math.min(totalPages-1,p+1))} disabled={tableViewPage>=totalPages-1} style={{ padding:"4px 12px", fontSize:11, fontWeight:600, borderRadius:5, border:`1px solid ${T.border}`, background:"transparent", color:tableViewPage>=totalPages-1?T.text3:T.accent, cursor:tableViewPage>=totalPages-1?"default":"pointer" }}>Next →</button>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* Shopify SKU tab */}
        {activeTab === "shopify" && <ShopifySkuTab />}

        {/* Revenue by channel */}
        {activeTab === "channels" && <Suspense fallback={<div style={{ padding:30, color:T.text3, fontSize:13 }}>Loading channels…</div>}><ScoreboardChannels /></Suspense>}

        {/* AI Chat tab */}
        {activeTab === "chat" && (
          <div style={{ display:"flex", flexDirection:"column", height:"calc(100vh - 200px)", minHeight:400 }}>
            {/* Messages */}
            <div style={{ flex:1, overflow:"auto", marginBottom:16 }}>
              {messages.length === 0 && (
                <div style={{ padding:"20px 0" }}>
                  <div style={{ fontSize:22, fontWeight:700, marginBottom:8 }}>Ask me anything about your data 🤖</div>
                  <div style={{ fontSize:13, color:T.text3, marginBottom:24, lineHeight:1.7 }}>
                    I have access to your Google Sheets scoreboard data. I can analyze trends, calculate metrics, compare periods, and generate charts.
                    {!hasData && <span style={{ color:"#f97316" }}> No data synced yet - click "↻ Sync" first.</span>}
                  </div>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
                    {PROMPTS.map(p => (
                      <button key={p} onClick={()=>sendMessage(p)}
                        style={{ padding:"7px 14px", fontSize:12, background:T.surface2, color:T.text2, border:`1px solid ${T.border}`, borderRadius:20, cursor:"pointer", transition:"all 0.12s" }}
                        onMouseEnter={e=>{e.currentTarget.style.background=T.accentDim;e.currentTarget.style.borderColor=T.accent+"60";e.currentTarget.style.color=T.accent;}}
                        onMouseLeave={e=>{e.currentTarget.style.background=T.surface2;e.currentTarget.style.borderColor=T.border;e.currentTarget.style.color=T.text2;}}>
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m, i) => <ChatMessage key={i} msg={m} />)}
              {aiLoading && (
                <div style={{ display:"flex", gap:10, alignItems:"flex-start" }}>
                  <div style={{ width:28, height:28, borderRadius:14, background:"#22c55e20", border:"1px solid #22c55e50", display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, fontWeight:700, color:"#22c55e" }}>AI</div>
                  <div style={{ background:T.surface2, border:`1px solid ${T.border}`, borderRadius:"2px 12px 12px 12px", padding:"12px 16px" }}>
                    <div style={{ display:"flex", gap:4 }}>
                      {[0,1,2].map(i => <div key={i} style={{ width:6, height:6, borderRadius:"50%", background:T.accent, animation:`bounce 1s ease-in-out ${i*0.15}s infinite` }} />)}
                    </div>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Input */}
            <div style={{ display:"flex", gap:10, flexShrink:0, borderTop:`1px solid ${T.border}`, paddingTop:16 }}>
              <input
                ref={inputRef}
                value={input}
                onChange={e=>setInput(e.target.value)}
                onKeyDown={e=>{ if(e.key==="Enter"&&!e.shiftKey&&input.trim()){ e.preventDefault(); sendMessage(input); }}}
                placeholder="Ask about your data... e.g. 'Show me revenue by month' or 'What's our ROAS trend?'"
                style={{ flex:1, padding:"10px 16px", fontSize:13, background:T.surface2, border:`1px solid ${T.border}`, borderRadius:10, color:T.text, outline:"none", fontFamily:"inherit" }}
              />
              <button onClick={()=>sendMessage(input)} disabled={aiLoading||!input.trim()}
                style={{ padding:"10px 20px", fontSize:13, fontWeight:700, background:T.accent, color:"#fff", border:"none", borderRadius:10, cursor:"pointer", opacity:aiLoading||!input.trim()?0.5:1 }}>
                Send
              </button>
            </div>
          </div>
        )}
      </div>

      <style>{`
        @keyframes bounce { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-4px)} }
        @keyframes spin { to { transform: rotate(360deg) } }
      `}</style>

      {/* Card Customization Modal */}
      {showCardCustomize && (() => {
        // Picker shares the master catalog so this list stays in sync
        // with what the daily sync function emits.
        const ALL_METRICS = SCOREBOARD_METRICS_CATALOG;
        const DEFAULT_KEYS = ["revenue","ad_spend","net_dollars","traffic","blended_cvr","new_orders","net_daily_subs","daily_cancels"];
        const currentKeys = new Set(userCards ? userCards.map(c => c.metric_key) : DEFAULT_KEYS);

        const toggleCard = async (metric) => {
          if (currentKeys.has(metric.key)) {
            // Remove
            await supabase.from("scoreboard_user_cards").delete().eq("user_id", userId).eq("metric_key", metric.key);
            if (userCards) {
              const next = userCards.filter(c => c.metric_key !== metric.key);
              setUserCards(next.length > 0 ? next : null);
            } else {
              // First time customizing - save all defaults minus this one
              const remaining = ALL_METRICS.filter(m => DEFAULT_KEYS.includes(m.key) && m.key !== metric.key);
              const rows = remaining.map((m, i) => ({ user_id: userId, metric_key: m.key, label: m.label, unit: m.unit, color: m.color, sort_order: i }));
              await supabase.from("scoreboard_user_cards").upsert(rows, { onConflict: "user_id,metric_key" });
              setUserCards(rows);
            }
          } else {
            // Add
            const newCard = { user_id: userId, metric_key: metric.key, label: metric.label, unit: metric.unit, color: metric.color, sort_order: (userCards?.length || DEFAULT_KEYS.length) };
            const { data } = await supabase.from("scoreboard_user_cards").upsert(newCard, { onConflict: "user_id,metric_key" }).select().single();
            if (data) {
              if (userCards) {
                setUserCards([...userCards, data]);
              } else {
                // First time adding - save defaults + new
                const defaults = ALL_METRICS.filter(m => DEFAULT_KEYS.includes(m.key));
                const rows = [...defaults, metric].map((m, i) => ({ user_id: userId, metric_key: m.key, label: m.label, unit: m.unit, color: m.color, sort_order: i }));
                await supabase.from("scoreboard_user_cards").upsert(rows, { onConflict: "user_id,metric_key" });
                setUserCards(rows);
              }
            }
          }
        };

        const resetToDefaults = async () => {
          await supabase.from("scoreboard_user_cards").delete().eq("user_id", userId);
          setUserCards(null);
        };

        return (
          <div onClick={() => setShowCardCustomize(false)} style={{ position:"fixed", inset:0, zIndex:200, display:"flex", alignItems:"center", justifyContent:"center" }}>
            <div style={{ position:"absolute", inset:0, background:"rgba(0,0,0,0.5)" }} />
            <div onClick={e => e.stopPropagation()} style={{ position:"relative", width:520, maxHeight:"80vh", background:T.surface, borderRadius:14, border:`1px solid ${T.border}`, boxShadow:"0 20px 60px rgba(0,0,0,0.4)", zIndex:201, display:"flex", flexDirection:"column", overflow:"hidden" }}>
              <div style={{ padding:"16px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", alignItems:"center", justifyContent:"space-between" }}>
                <div>
                  <div style={{ fontSize:15, fontWeight:700 }}>Customize KPI Cards</div>
                  <div style={{ fontSize:11, color:T.text3, marginTop:2 }}>Choose which metrics appear on your overview</div>
                </div>
                <button onClick={() => setShowCardCustomize(false)} style={{ background:"none", border:"none", color:T.text3, cursor:"pointer", fontSize:18 }}>×</button>
              </div>
              {/* Search + category-grouped picker. With 100+ metrics the flat
                  list was unusable; the search input matches against label and key,
                  and groups are collapsed by default with a header chip showing how
                  many in each group are currently selected. */}
              <div style={{ padding:"10px 20px 0 20px" }}>
                <input
                  type="text"
                  value={cardSearch}
                  onChange={e => setCardSearch(e.target.value)}
                  placeholder="Search metrics…"
                  style={{ width:"100%", padding:"8px 12px", fontSize:12, border:`1px solid ${T.border}`, borderRadius:8, background:T.surface2, color:T.text, outline:"none" }}
                />
              </div>
              <div style={{ flex:1, overflow:"auto", padding:"12px 20px" }}>
                {(() => {
                  const q = (cardSearch || "").trim().toLowerCase();
                  // Group key → ordered metric list (preserves catalog order within group).
                  const grouped = {};
                  ALL_METRICS.forEach(m => {
                    const matchesSearch = !q || m.label.toLowerCase().includes(q) || m.key.toLowerCase().includes(q);
                    if (!matchesSearch) return;
                    const g = m.group || "Other";
                    if (!grouped[g]) grouped[g] = [];
                    grouped[g].push(m);
                  });
                  // Group order matches GROUP_ORDER so the headline stuff comes first.
                  const groupNames = SCOREBOARD_GROUP_ORDER.filter(g => grouped[g]).concat(
                    Object.keys(grouped).filter(g => !SCOREBOARD_GROUP_ORDER.includes(g))
                  );
                  if (groupNames.length === 0) {
                    return <div style={{ fontSize:12, color:T.text3, padding:"20px 4px", textAlign:"center" }}>No metrics match “{cardSearch}”</div>;
                  }
                  return groupNames.map(group => {
                    const items = grouped[group];
                    const activeInGroup = items.filter(m => currentKeys.has(m.key)).length;
                    return (
                      <div key={group} style={{ marginBottom:14 }}>
                        <div style={{ display:"flex", alignItems:"center", gap:6, padding:"4px 2px 6px 2px", borderBottom:`1px solid ${T.border}`, marginBottom:6 }}>
                          <div style={{ fontSize:10, fontWeight:700, color:T.text3, textTransform:"uppercase", letterSpacing:0.5 }}>{group}</div>
                          {activeInGroup > 0 && (
                            <div style={{ fontSize:9, fontWeight:700, color:T.accent, background:T.accentDim, padding:"1px 6px", borderRadius:8 }}>{activeInGroup}</div>
                          )}
                          <div style={{ marginLeft:"auto", fontSize:9, color:T.text3 }}>{items.length}</div>
                        </div>
                        {items.map(metric => {
                          const isActive = currentKeys.has(metric.key);
                          return (
                            <div key={metric.key} onClick={() => toggleCard(metric)}
                              style={{ display:"flex", alignItems:"center", gap:12, padding:"8px 12px", borderRadius:8, cursor:"pointer", marginBottom:3,
                                background:isActive ? T.accentDim : "transparent", border:`1px solid ${isActive ? T.accent+"40" : "transparent"}` }}
                              onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = T.surface2; }}
                              onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = "transparent"; }}>
                              <div style={{ width:10, height:10, borderRadius:5, background:metric.color, flexShrink:0 }} />
                              <div style={{ flex:1 }}>
                                <div style={{ fontSize:13, fontWeight:isActive ? 600 : 400, color:T.text }}>{metric.label}</div>
                                <div style={{ fontSize:10, color:T.text3 }}>{metric.key} · {metric.unit === "$" ? "Dollar" : metric.unit === "%" ? "Percentage" : "Count"}</div>
                              </div>
                              <div style={{ width:20, height:20, borderRadius:4, border:`2px solid ${isActive ? T.accent : T.border}`, background:isActive ? T.accent : "transparent",
                                display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, color:"#fff", flexShrink:0 }}>
                                {isActive && "✓"}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  });
                })()}
              </div>
              <div style={{ padding:"12px 20px", borderTop:`1px solid ${T.border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                <button onClick={resetToDefaults} style={{ fontSize:11, color:T.text3, background:"none", border:"none", cursor:"pointer", textDecoration:"underline" }}>Reset to defaults</button>
                <div style={{ fontSize:11, color:T.text3 }}>{currentKeys.size} card{currentKeys.size !== 1 ? "s" : ""} selected</div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
