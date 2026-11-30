-- Revenue by channel, per day, for the Scoreboard "Channels" tab.
-- Shopify channels come from the order copies (orders_360_v2, by Shopify source_name):
--   web (incl. Recharge renewals), tiktok (TikTok Shop), amazon_mcf, draft, other.
-- Amazon comes from the scorecard (amazon_revenue / amazon_orders), the same figures
-- the Scoreboard's Revenue metric adds to Shopify sales.
CREATE OR REPLACE VIEW wh_channel_daily WITH (security_invoker = true) AS
  SELECT org_id, date, country, channel, order_type,
         sum(orders)::int AS orders, sum(customers)::int AS customers,
         sum(gross_sales) AS gross_sales, sum(discounts) AS discounts, sum(refunds) AS refunds,
         sum(net_revenue) AS net_revenue
    FROM wh_orders_daily
   GROUP BY org_id, date, country, channel, order_type
  UNION ALL
  SELECT org_id, date, country_code, 'amazon', 'one_time',
         NULLIF(metrics->>'amazon_orders', '')::numeric::int, NULL,
         NULL, NULL, NULL,
         NULLIF(metrics->>'amazon_revenue', '')::numeric
    FROM wh_scorecard_daily
   WHERE NULLIF(metrics->>'amazon_revenue', '') IS NOT NULL OR NULLIF(metrics->>'amazon_orders', '') IS NOT NULL;

-- All countries together (what the tab loads unless a country is picked).
CREATE OR REPLACE VIEW wh_channel_daily_all WITH (security_invoker = true) AS
  SELECT org_id, date, channel, order_type,
         sum(orders)::int AS orders, sum(customers)::int AS customers,
         sum(gross_sales) AS gross_sales, sum(discounts) AS discounts, sum(refunds) AS refunds,
         sum(net_revenue) AS net_revenue
    FROM wh_channel_daily
   GROUP BY org_id, date, channel, order_type;

-- Countries with revenue, biggest first, for the country picker.
CREATE OR REPLACE VIEW wh_channel_countries WITH (security_invoker = true) AS
  SELECT org_id, country, sum(net_revenue) AS net_revenue
    FROM wh_channel_daily
   WHERE date > current_date - 365
   GROUP BY org_id, country;

GRANT SELECT ON wh_channel_daily, wh_channel_daily_all, wh_channel_countries TO authenticated;
