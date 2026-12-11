
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const admin = require('firebase-admin');

admin.initializeApp({
  projectId: process.env.FIREBASE_PROJECT_ID || 'helm-496923',
});

const pool = new Pool({
  host: process.env.PGHOST || '/cloudsql/helm-496923:us-central1:helm-db',
  user: process.env.PGUSER || 'helmuser',
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'helm',
  port: parseInt(process.env.PGPORT || '5432', 10),
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  console.error('Postgres pool error:', err);
});

async function withAuthedClient(claims, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
      claims ? JSON.stringify(claims) : '',
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

const app = express();
// Compress JSON (Cloud Run doesn't); large PostgREST results such as the
// QuickBooks tables and warehouse copies shrink roughly 10x.
app.use(require('compression')({ threshold: 1024 }));
app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET','POST','PUT','DELETE','PATCH','OPTIONS'],
  allowedHeaders: ['Authorization','Content-Type','x-client-info','apikey','X-Requested-With','Prefer','Accept-Profile','Content-Profile','Range','Range-Unit','X-Helm-Rest','x-upsert','Cache-Control'],
  // supabase-js reads row counts ({ count: 'exact' }) from Content-Range; a
  // cross-origin page can only see it if it is exposed (as Supabase does).
  exposedHeaders: ['Content-Range','Range-Unit','Preference-Applied','Location','X-Helm-Rest'],
  // Let the browser reuse a preflight for 2h instead of re-asking (default 5s)
  // before nearly every request.
  maxAge: 7200,
}));
// public-form takes up to six 5 MB files as base64 in JSON; parse it first with
// a larger limit (express.json skips bodies already parsed).
app.use('/public-form', express.json({ limit: '45mb' }));
// Gorgias fills its template as text; parse it ourselves (routes/plm-support-hook.js).
app.use('/gorgias-hook', express.text({ type: '*/*', limit: '1mb' }));
// Lab report PDFs arrive base64 in JSON (routes/plm-lab.js).
app.use('/plm-lab', express.json({ limit: '30mb' }));
app.use(express.json({ limit: '10mb' }));

app.get('/health', (_req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

// Supabase-compatible URL aliases: supabase-js calls <base>/functions/v1/<name>;
// helm-api serves functions at /<name>. Rewrite before the gate so the gate
// classifies the real route.
app.use((req, _res, next) => {
  if (req.url.startsWith('/functions/v1/')) req.url = req.url.slice('/functions/v1'.length);
  next();
});

// Default-deny gate in front of every route below (see lib/auth-gate.js).
const { authGate } = require('./lib/auth-gate');
app.use(authGate({ pool, verifyIdToken: (t) => admin.auth().verifyIdToken(t) }));

async function requireAuth(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'missing_authorization' });
  try {
    const decoded = await admin.auth().verifyIdToken(token);
    req.firebase = decoded;
    req.jwtClaims = decoded;
    // Resolve the Helm profile UUID so routes can use req.user.helm_user.uid.
    // (organizer/actor columns FK to profiles(id), not Firebase UIDs.)
    try {
      const { rows } = await pool.query(
        `SELECT id FROM profiles WHERE firebase_uid = $1 LIMIT 1`, [decoded.sub]
      );
      req.user = { helm_user: { uid: rows[0]?.id || null, firebase_uid: decoded.sub, email: decoded.email || null } };
      // Database claims Supabase-style: auth.uid() is the Helm profile id (what
      // RLS policies and SECURITY DEFINER checks compare against), not the
      // Firebase uid. Used by withAuthedClient().
      req.jwtClaims = { ...decoded, sub: rows[0]?.id || null, firebase_sub: decoded.sub, role: 'authenticated', email: decoded.email || null };
    } catch (e) {
      console.error('profile resolution failed in requireAuth:', e?.message);
      req.user = { helm_user: { uid: null, firebase_uid: decoded.sub, email: decoded.email || null } };
    }
    next();
  } catch (err) {
    console.error('verifyIdToken failed:', err?.message);
    res.status(401).json({ error: 'invalid_token' });
  }
}

function optionalAuth(req, _res, next) {
  req.jwtClaims = null;
  next();
}

const helpers = { requireAuth, optionalAuth, withAuthedClient, pool };

require('./routes/health-detailed')(app, helpers);
require('./routes/whoami')(app, helpers);
require('./routes/scoreboard-chat')(app, helpers);
require('./routes/metric-source')(app, helpers);
require('./routes/slack-notify')(app, helpers);
require('./routes/slack-update')(app, helpers);
require('./routes/slack-interactivity')(app, helpers);
require('./routes/invoice-ai')(app, helpers);
require('./routes/invoice-inbound')(app, helpers);
require('./routes/notion-import')(app, helpers);
require('./routes/asana-proxy')(app, helpers);
require('./routes/import-expenses')(app, helpers);
require('./routes/meta-social')(app, helpers);
require('./routes/tiktok-social')(app, helpers);
require('./routes/cx-export-runner')(app, helpers);
require('./routes/qbo-auth-url')(app, helpers);
require('./routes/shopify-store-token')(app, helpers);
require('./routes/qbo-callback')(app, helpers);
require('./routes/qbo-sync')(app, helpers);
require('./routes/qbo-account-txns')(app, helpers);
require('./routes/qbo-balance-trend')(app, helpers);
require('./routes/zbb')(app, helpers);
require('./routes/qbo-auto-sync')(app, helpers);
require('./routes/qbo-push')(app, helpers);
require('./routes/qbo-attachments')(app, helpers);
require('./routes/shopify-callback')(app, helpers);
require('./routes/shopify-sync')(app, helpers);
require('./routes/shopify-auto-sync')(app, helpers);
require('./routes/ramp-sync')(app, helpers);
require('./routes/gmail-scan')(app, helpers);
require('./routes/sheets-preview')(app, helpers);
require('./routes/sheets-explore')(app, helpers);
require('./routes/sheets-sync')(app, helpers);
require('./routes/sheets-daily-sync')(app, helpers);
require('./routes/google-docs-sync')(app, helpers);
require('./routes/send-invite')(app, helpers);
require('./routes/accept-invite')(app, helpers);
require('./routes/manage-user')(app, helpers);
require('./routes/remove-user')(app, helpers);
require('./routes/invite-user')(app, helpers);
require('./routes/invite-external-collaborator')(app, helpers);
require('./routes/call-manager')(app, helpers);
require('./routes/livekit-webhook')(app, helpers);
require('./routes/esign')(app, helpers);
require('./routes/esign-pdf')(app, helpers);
require('./routes/cron')(app, helpers);
require('./routes/auth-bind')(app, helpers);
require('./routes/shopify-debug')(app, helpers);
require('./routes/scorecard-auto-calc')(app, helpers);
require('./routes/ai-chat')(app, helpers);
require('./routes/ai-deploy')(app, helpers);
require('./routes/plm-ai')(app, helpers);
require('./routes/metabase-sync')(app, helpers);
require('./routes/rest')(app, helpers);
require('./routes/storage')(app, helpers);
require('./routes/import-auth-users')(app, helpers);
require('./routes/rd-advisor')(app, helpers);
require('./routes/plm-copilot')(app, helpers);
require('./routes/plm-reviews')(app, helpers);
require('./routes/plm-support-sync')(app, helpers);
require('./routes/plm-support-hook')(app, helpers);
require('./routes/plm-lab')(app, helpers);
require('./routes/plm-work')(app, helpers);
require('./routes/db-inspect')(app, helpers);
// Ported from Supabase Edge Functions for the cutover.
require('./routes/notification-dispatch')(app, helpers);
require('./routes/shopify-backfill')(app, helpers);
require('./routes/scoreboard-remap')(app, helpers);
require('./routes/public-form')(app, helpers);
require('./routes/public-org')(app, helpers);
require('./routes/asana-sync')(app, helpers);
require('./routes/cost-explorer')(app, helpers);
require('./routes/plm-rfp-assist')(app, helpers);
require('./routes/metabase-daily-sync')(app, helpers);
require('./routes/warehouse-sync')(app, helpers);
require('./routes/doc-ai')(app, helpers);
require('./routes/fin-analyze')(app, helpers);
require('./routes/cx-tone-check')(app, helpers);
require('./routes/cx-appreciation-drafter')(app, helpers);
require('./routes/cx-ai-draft')(app, helpers);
require('./routes/cx-moderate')(app, helpers);
require('./routes/cx-kb-gap-report')(app, helpers);
require('./routes/call-ai')(app, helpers);
require('./routes/cx-fulfillment-crawler')(app, helpers);
require('./routes/cx-agent-assist')(app, helpers);
require('./routes/cx-shopify-actions')(app, helpers);
require('./routes/sourcing-agent')(app, helpers);
require('./routes/cx-email')(app, helpers);
require('./routes/metabase-debug')(app, helpers);
require('./routes/automation-engine')(app, helpers);
require('./routes/ar-reminders')(app, helpers);
require('./routes/ap-alerts')(app, helpers);
require('./routes/ical-proxy')(app, helpers);
require('./routes/calendar-manager')(app, helpers);
require('./routes/shopify-token-relay')(app, helpers);
require('./routes/data-mirror-export')(app, helpers);

app.use((req, res) => {
  res.status(404).json({ error: 'not_found', path: req.path });
});

app.use((err, _req, res, _next) => {
  console.error('Unhandled:', err);
  res.status(500).json({ error: 'internal', message: err?.message || String(err) });
});

const PORT = parseInt(process.env.PORT || '8080', 10);
const { runMigrations } = require('./lib/migrate');
const path = require('path');
runMigrations(pool, path.join(__dirname, '..', 'migrations'))
  .catch((e) => console.error('[migrate] unexpected:', e?.message))
  .finally(() => {
    app.listen(PORT, () => {
      console.log(`helm-api listening on :${PORT}`);
    });
  });
