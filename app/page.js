"use client";
import { useState, useEffect, useCallback, useRef, Suspense, lazy, Component } from "react";
import { T } from "./tokens";
import { supabase } from "./lib/supabase";
import { useAuth } from "./lib/auth";
import { parsePath, pathFor } from "./lib/routes";
import { useTheme, _setTokens } from "./lib/theme";
import { ModalProvider } from "./lib/modal";
import AuthPage from "./components/AuthPage";
import Sidebar, { NAV_ITEMS } from "./components/Sidebar";
import DashboardView from "./components/Dashboard";
import CommandPalette from "./components/CommandPalette";
import NotificationBell from "./components/NotificationBell";

// Lazy load all non-dashboard views
const ProjectsView = lazy(() => import("./components/Projects"));
const WorkView = lazy(() => import("./components/work/Work"));
const OKRsView = lazy(() => import("./components/OKRs"));
const ScorecardView = lazy(() => import("./components/Scorecard"));
const MessagesView = lazy(() => import("./components/Messages"));
const DocsView = lazy(() => import("./components/Docs"));
const CalendarView = lazy(() => import("./components/Calendar"));
const CallsView = lazy(() => import("./components/Calls"));
const CampaignsView = lazy(() => import("./components/Campaigns"));
const PLMView = lazy(() => import("./components/PLM"));
const ERPView = lazy(() => import("./components/ERP"));
const WMSView = lazy(() => import("./components/WMS"));
const ThreePLBillingView = lazy(() => import("./components/ThreePLBilling"));
const FinanceView = lazy(() => import("./components/Finance"));
const ScoreboardView2 = lazy(() => import("./components/Scoreboard"));
const AutomationView = lazy(() => import("./components/Automation"));
const ReportsView = lazy(() => import("./components/Reports"));
const InboxView = lazy(() => import("./components/Inbox"));
const SettingsView = lazy(() => import("./components/Settings"));
const LearningView = lazy(() => import("./components/Learning"));
const SupportView = lazy(() => import("./components/Support"));
const PeopleView = lazy(() => import("./components/People"));
const ActivityView = lazy(() => import("./components/Activity"));
const AIBuilderView = lazy(() => import("./components/AIBuilder"));
const ESignView = lazy(() => import("./components/ESign"));

const LazyFallback = () => (
  <div style={{ display: "flex", height: "100%", alignItems: "center", justifyContent: "center", color: T.text3, fontSize: 13 }}>Loading…</div>
);

class ChunkErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, msg: "" }; }
  static getDerivedStateFromError(error) { return { hasError: true, msg: error?.message || String(error) }; }
  componentDidCatch(error, info) {
    const msg = `${error?.name || ""}: ${error?.message || error}`;
    // Stale-deploy chunk failures (JS, CSS, or dynamic import): reload once to
    // pick up the new build. sessionStorage guards against a reload loop.
    if (/ChunkLoadError|Loading chunk|Loading CSS chunk|dynamically imported module|Importing a module script failed/i.test(msg)) {
      const last = Number(sessionStorage.getItem("helm_chunk_reload") || 0);
      if (Date.now() - last > 15000) {
        sessionStorage.setItem("helm_chunk_reload", String(Date.now()));
        window.location.reload();
        return;
      }
    }
    console.error("[HelmErrorBoundary]", error, info?.componentStack);
    // Report to client_errors so crashes are diagnosable without a screen share.
    try {
      supabase.from("client_errors").insert({
        message: msg.slice(0, 2000),
        stack: (error?.stack || "").slice(0, 6000),
        component_stack: (info?.componentStack || "").slice(0, 6000),
        path: typeof window !== "undefined" ? window.location.pathname + window.location.hash : null,
        user_email: (typeof window !== "undefined" && window.__helmUserEmail) || null,
        user_agent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 300) : null,
      }).then(() => {});
    } catch (e) {}
  }
  render() {
    if (this.state.hasError) return (
      <div style={{ display: "flex", height: "100%", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12, color: "#94a3b8" }}>
        <div style={{ fontSize: 14 }}>Something went wrong loading this page.</div>
        {this.state.msg ? <div style={{ fontSize: 12, color: "#64748b", maxWidth: 560, textAlign: "center", wordBreak: "break-word" }}>{this.state.msg}</div> : null}
        <button onClick={() => window.location.reload()} style={{ padding: "8px 16px", fontSize: 13, borderRadius: 6, border: "none", background: "#3b82f6", color: "#fff", cursor: "pointer" }}>Reload</button>
      </div>
    );
    return this.props.children;
  }
}

function SetPasswordPage() {
  const { setPassword, signOut, user } = useAuth();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSetPassword = async () => {
    setError("");
    if (pw.length < 8) return setError("Password must be at least 8 characters");
    if (pw !== pw2) return setError("Passwords do not match");
    setSaving(true);
    const result = await setPassword(pw);
    if (result.error) setError(result.error.message);
    setSaving(false);
  };

  return (
    <div style={{ display: "flex", height: "100vh", width: "100vw", background: T.bg, alignItems: "center", justifyContent: "center" }}>
      <div style={{ width: 400, padding: 36, background: T.surface, borderRadius: 16, border: `1px solid ${T.border}`, boxShadow: "0 8px 32px rgba(0,0,0,0.12)" }}>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ width: 52, height: 52, borderRadius: 14, background: `linear-gradient(135deg, ${T.accent}, #a855f7)`, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 24, fontWeight: 900, color: "#fff", marginBottom: 12 }}>H</div>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: T.text, marginBottom: 4 }}>Welcome to Helm</h1>
          <p style={{ fontSize: 13, color: T.text3 }}>Set a password to secure your account</p>
          <p style={{ fontSize: 11, color: T.text3, marginTop: 4 }}>{user?.email}</p>
        </div>
        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: T.text3, display: "block", marginBottom: 4 }}>Password</label>
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Minimum 8 characters"
            style={{ width: "100%", padding: "10px 14px", fontSize: 14, color: T.text, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 8, outline: "none", fontFamily: "inherit", boxSizing: "border-box" }} />
        </div>
        <div style={{ marginBottom: 20 }}>
          <label style={{ fontSize: 12, fontWeight: 600, color: T.text3, display: "block", marginBottom: 4 }}>Confirm Password</label>
          <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="Type password again"
            onKeyDown={e => e.key === "Enter" && handleSetPassword()}
            style={{ width: "100%", padding: "10px 14px", fontSize: 14, color: T.text, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 8, outline: "none", fontFamily: "inherit", boxSizing: "border-box" }} />
        </div>
        {error && <div style={{ padding: "8px 12px", borderRadius: 6, background: "#ef444415", color: "#ef4444", fontSize: 12, marginBottom: 14 }}>{error}</div>}
        <button onClick={handleSetPassword} disabled={saving || !pw || !pw2}
          style={{ width: "100%", padding: "12px 20px", fontSize: 14, fontWeight: 700, borderRadius: 8, border: "none", background: T.accent, color: "#fff", cursor: saving ? "wait" : "pointer", opacity: saving || !pw || !pw2 ? 0.6 : 1, marginBottom: 12 }}>
          {saving ? "Setting password..." : "Set Password & Continue"}
        </button>
        <div style={{ textAlign: "center" }}>
          <button onClick={signOut} style={{ background: "none", border: "none", color: T.text3, cursor: "pointer", fontSize: 12 }}>Sign out</button>
        </div>
      </div>
    </div>
  );
}

export default function HelmApp() {
  const { user, profile, loading: authLoading, signOut, needsPasswordSetup, orgId, orgs, switchOrg } = useAuth();
  useEffect(() => { if (typeof window !== "undefined") window.__helmUserEmail = user?.email || profile?.email || null; }, [user?.email, profile?.email]);
  const { tokens, mode } = useTheme();
  _setTokens(tokens); // sync theme tokens to global singleton for T proxy
  const [active, setActive] = useState("dashboard");
  const [expanded, setExpanded] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  
  // Import and use responsive context (falls back to false during SSR)
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 769);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [pendingTaskId, setPendingTaskId] = useState(null);
  const [pendingProjectId, setPendingProjectId] = useState(null);
  // New Projects suite (beta): each person opts in from the classic module and can switch back.
  const [projectsBeta, _setProjectsBeta] = useState(false);
  useEffect(() => { try { if (window.localStorage.getItem("helm_projects_beta") === "1") _setProjectsBeta(true); } catch {} }, []);
  const setProjectsBeta = useCallback((on) => { _setProjectsBeta(on); try { window.localStorage.setItem("helm_projects_beta", on ? "1" : "0"); } catch {} }, []);

  // Deep links: #projects/t/<taskId> or #projects/p/<projectId>
  // Captured on first paint - even before sign-in - and stashed, because the auth redirect
  // drops the URL fragment. Consumed once the user is present.
  // Links are /projects/p/<id> (current) or #projects/p/<id> (older shared links).
  const deepFromUrl = () => {
    const m = (window.location.hash || "").match(/^#projects\/(t|p)\/([0-9a-f-]{36})/i);
    if (m) return m[1] + ":" + m[2];
    const d = parsePath(window.location.pathname).deep;
    return d ? d.kind + ":" + d.id : null;
  };
  useEffect(() => {
    const raw = deepFromUrl();
    if (raw) { try { sessionStorage.setItem("helm_deeplink", raw); } catch (_) {} }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Consume the stashed deep link exactly once per page load. Without this guard the effect
  // re-fires whenever Firebase re-emits `user` (token refresh, ~hourly) and, because Projects
  // mirrors the open project into the hash, it would drag you back into Projects mid-session.
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (!user || deepLinkDone.current) return;
    deepLinkDone.current = true;
    let raw = deepFromUrl();
    if (!raw) { try { raw = sessionStorage.getItem("helm_deeplink"); } catch (_) {} }
    try { sessionStorage.removeItem("helm_deeplink"); } catch (_) {}
    if (!raw) return;
    const [kind, id] = raw.split(":");
    setActive("projects");
    if (kind === "t") setPendingTaskId(id); else setPendingProjectId(id);
  }, [user]);
  const [allowedModules, setAllowedModules] = useState(null); // null = loading, array = loaded
  const [isAdmin, setIsAdmin] = useState(false);
  const [isExternal, setIsExternal] = useState(false);

  // External users always land on Projects (they have no other access)
  useEffect(() => {
    if (isExternal && active !== "projects" && active !== "settings") {
      setActive("projects");
    }
  }, [isExternal, active]);

  // Persist the current module across refreshes so you land back where you were.
  // The URL path wins (/scoreboard, /erp/demand-planning); otherwise the last module used.
  useEffect(() => {
    const route = parsePath(window.location.pathname);
    if (route.module) {
      setActive(route.module);
      if (route.sub && (route.module === "erp" || route.module === "finance")) setPendingSubView(route.sub);
      return;
    }
    try { const saved = localStorage.getItem("helm_active"); if (saved) setActive(saved); } catch (e) {}
  }, []);
  // Keep the address bar on the open module (helm.earthbreeze.com/scoreboard).
  // Sub-paths (/erp/<view>, /projects/p/<id>) are written by those modules.
  // The first run is skipped: it sees the initial "dashboard" before the path
  // above has been applied.
  const urlSynced = useRef(false);
  useEffect(() => {
    if (!urlSynced.current) { urlSynced.current = true; return; }
    const cur = parsePath(window.location.pathname).module || "dashboard";
    const legacyHash = (window.location.hash || "").startsWith("#projects/");
    if (cur === active && !(legacyHash && active !== "projects")) return;
    if (active === "projects" && legacyHash) return; // Projects rewrites it to a path itself
    window.history.pushState(null, "", pathFor(active) + window.location.search);
  }, [active]);
  // Back / forward buttons move between modules.
  useEffect(() => {
    const onPop = () => {
      const route = parsePath(window.location.pathname);
      setActive(route.module || "dashboard");
      if (route.sub && (route.module === "erp" || route.module === "finance")) setPendingSubView(route.sub);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    try { if (active && active !== "spend_request") localStorage.setItem("helm_active", active); } catch (e) {}
  }, [active]);

  // Load user module permissions from org_memberships
  useEffect(() => {
    if (!user) return;
    (async () => {
      let membership = null, mErr = null;
      for (let i = 0; i < 3; i++) {
        ({ data: membership, error: mErr } = await supabase.from("org_memberships").select("role, module_permissions").eq("user_id", user.id).maybeSingle());
        if (!mErr && membership) break;
        await new Promise(r => setTimeout(r, 1200 * (i + 1)));
      }
      if (membership) {
        const isOwnerOrAdmin = membership.role === "owner" || membership.role === "admin";
        setIsAdmin(isOwnerOrAdmin);
        setIsExternal(false);
        if (isOwnerOrAdmin) {
          setAllowedModules(null); // full access
        } else {
          // Module permissions interpretation:
          // - perms = null or {} → full access (legacy behavior, only true for admins now after backfill)
          // - perms = { _default_deny: true, ... } → DEFAULT DENY: only modules with explicit `true` are allowed
          //                                          (Dashboard + Settings are always allowed by guards)
          // - perms = { foo: false, bar: false, ... } → BLOCK MODE: explicitly listed false keys are blocked
          // - perms = { _default_deny: true, foo: true, bar: true } → DEFAULT DENY + explicit grants
          const perms = membership.module_permissions || {};
          if (perms._default_deny === true) {
            // Default-deny mode. Compute allow-list from any keys with value === true.
            const allowed = Object.keys(perms).filter(k => k !== "_default_deny" && perms[k] === true);
            setAllowedModules({ mode: "allow", allowed, perms });
          } else {
            // Legacy block mode (explicit false flags). Empty {} == full access.
            const blocked = Object.keys(perms).filter(k => perms[k] === false);
            setAllowedModules(blocked.length > 0 ? { mode: "block", blocked, perms } : null);
          }
        }
      } else {
        // No org_membership - check if this is an external collaborator
        const { data: profileRow } = await supabase.from("profiles").select("is_external").eq("id", user.id).maybeSingle();
        if (profileRow?.is_external) {
          // External collaborator: only Projects allowed.
          setIsExternal(true);
          setIsAdmin(false);
          // Use 'block' mode with everything-except-projects-and-dashboard blocked.
          // Dashboard is always allowed by the renderView guard, so we only need to
          // restrict the sidebar to show 'projects' (and Settings/profile).
          const blockedAll = ["okrs","scorecard","learning","support","scoreboard","messages","docs","calendar","calls","campaigns","plm","erp","wms","finance","automation","reports","people","cx","content","creative","demand_planning"];
          const perms = {};
          blockedAll.forEach(k => { perms[k] = false; });
          setAllowedModules({ mode: "block", blocked: blockedAll, perms });
        } else {
          const isOwner = profile?.email?.includes("ben.smith@earthbreeze");
          setIsExternal(false);
          setIsAdmin(isOwner);
          setAllowedModules(isOwner ? null : { mode: "allow", allowed: [], perms: { _default_deny: true } });
        }
      }
    })();
  }, [user?.id, profile?.email]);

  // Enhanced setActive that can also pass a task ID to open
  const [pendingSubView, setPendingSubView] = useState(null);
  const navigateTo = useCallback((module, taskIdOrSubView) => {
    if (typeof taskIdOrSubView === "string" && !taskIdOrSubView.match(/^[0-9a-f-]{36}$/)) {
      // It's a sub-view name, not a UUID task ID
      setPendingSubView(taskIdOrSubView);
    } else if (taskIdOrSubView) {
      setPendingTaskId(taskIdOrSubView);
    }
    setActive(module);
  }, []);
  const navigateToProject = useCallback((pid) => { setPendingProjectId(pid); setActive("projects"); }, []);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [badges, setBadges] = useState({});
  const [globalToast, setGlobalToast] = useState(null);

  // Handle QBO OAuth redirect params (Intuit sends back to root URL)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);

    if (params.get("qbo_connected")) {
      const co = params.get("company");
      setGlobalToast({ msg: `QuickBooks${co ? ` (${decodeURIComponent(co)})` : ""} connected successfully ✓`, color: "#22c55e" });
      setActive("erp");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (params.get("qbo_disconnected")) {
      setGlobalToast({ msg: "QuickBooks disconnected", color: "#8b93a8" });
      setActive("settings");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (params.get("qbo_reconnect")) {
      setGlobalToast({ msg: "Reconnect QuickBooks from Settings → Integrations", color: "#f97316" });
      setActive("settings");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (params.get("qbo_error")) {
      setGlobalToast({ msg: `QBO connection error: ${params.get("qbo_error")}`, color: "#ef4444" });
      setActive("settings");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  // Auto-dismiss global toast
  useEffect(() => {
    if (!globalToast) return;
    const t = setTimeout(() => setGlobalToast(null), 5000);
    return () => clearTimeout(t);
  }, [globalToast]);

  useEffect(() => {
    let gPressed = false; let gTimer = null;
    const fn = (e) => {
      const isInput = typeof e.target?.matches === "function" && e.target.matches("input,textarea,select,[contenteditable]");
      if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); setCmdOpen(p => !p); return; }
      if (isInput) return;
      if (e.key === "?") { e.preventDefault(); setShowShortcuts(p => !p); return; }
      // G+key navigation (press G then a letter)
      if (e.key === "g" || e.key === "G") { gPressed = true; clearTimeout(gTimer); gTimer = setTimeout(() => { gPressed = false; }, 800); return; }
      if (gPressed) {
        gPressed = false;
        const navMap = { d: "dashboard", p: "projects", o: "okrs", m: "messages", c: "calendar", r: "reports", s: "settings" };
        if (navMap[e.key]) { e.preventDefault(); setActive(navMap[e.key]); return; }
      }
      // Number shortcuts: 1-9 for sidebar items
      const num = parseInt(e.key);
      if (num >= 1 && num <= 9) {
        const items = NAV_ITEMS.filter(n => n.key !== "settings");
        if (items[num - 1]) { setActive(items[num - 1].key); }
      }
    };
    document.addEventListener("keydown", fn);
    return () => { document.removeEventListener("keydown", fn); clearTimeout(gTimer); };
  }, []);

  // Load sidebar badge counts. Counts are cached for a minute: this used to
  // re-run ~10 queries (one per message channel, in sequence) on every click.
  const badgeCache = useRef({ at: 0, userId: null, raw: null });
  useEffect(() => {
    if (!user) return;
    const applyBadges = ({ overdue, unreadMsgs, staleKRs, pendingNotifs }) => setBadges({
      projects: active === "projects" ? null : overdue > 0 ? overdue : null,
      messages: active === "messages" ? null : unreadMsgs > 0 ? unreadMsgs : null,
      okrs: active === "okrs" ? null : staleKRs > 0 ? staleKRs : null,
      inbox: active === "inbox" ? null : pendingNotifs > 0 ? pendingNotifs : null,
      activity: active === "activity" ? null : pendingNotifs > 0 ? pendingNotifs : null,
    });
    const c = badgeCache.current;
    if (c.raw && c.userId === user.id && Date.now() - c.at < 60000) { applyBadges(c.raw); return; }
    (async () => {
      try {
        const now = new Date().toISOString().split("T")[0];
        const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
        const [
          { count: overdue },
          { data: myReads },
          { data: myKRs },
          { count: pendingNotifs },
        ] = await Promise.all([
          supabase.from("tasks").select("id", { count: "exact", head: true })
            .is("deleted_at", null).lt("due_date", now).neq("status", "done"),
          supabase.from("message_reads").select("*").eq("user_id", user.id),
          supabase.from("key_results").select("id").eq("owner_id", user.id).is("deleted_at", null),
          supabase.from("notifications").select("id", { count: "exact", head: true })
            .eq("user_id", user.id).eq("is_read", false),
        ]);

        // Count unread messages across all channels
        let unreadMsgs = 0;
        const readMap = {};
        (myReads || []).forEach(r => { readMap[r.channel_id] = r; });
        const { data: channels } = await supabase.from("channels").select("id").eq("is_archived", false);
        if (channels?.length) {
          const counts = await Promise.all(channels.map(ch => {
            const since = readMap[ch.id]?.last_read_at || "2000-01-01T00:00:00Z";
            return supabase.from("messages").select("id", { count: "exact", head: true })
              .eq("channel_id", ch.id).neq("author_id", user.id).gt("created_at", since).is("deleted_at", null);
          }));
          channels.forEach((ch, i) => {
            const count = counts[i].count;
            const isManualUnread = readMap[ch.id]?.is_unread_override;
            if (isManualUnread || count > 0) unreadMsgs += (count || 0) + (isManualUnread && count === 0 ? 1 : 0);
          });
        }

        // Count stale KRs (no check-in in 7+ days)
        let staleKRs = 0;
        if (myKRs?.length) {
          const { data: recentCIs } = await supabase.from("okr_check_ins")
            .select("key_result_id").in("key_result_id", myKRs.map(k => k.id)).gte("created_at", weekAgo);
          const checkedIds = new Set((recentCIs || []).map(c => c.key_result_id));
          staleKRs = myKRs.filter(k => !checkedIds.has(k.id)).length;
        }

        const raw = { overdue, unreadMsgs, staleKRs, pendingNotifs };
        badgeCache.current = { at: Date.now(), userId: user.id, raw };
        applyBadges(raw);
      } catch (e) { console.warn("Badge count fetch failed:", e); }
    })();
  }, [user?.id, active]);

  // Clear badge when visiting that section
  useEffect(() => {
    if (active && badges[active]) {
      setBadges(prev => ({ ...prev, [active]: null }));
    }
  }, [active]);

  if (authLoading) return (
    <div style={{ display: "flex", height: "100vh", width: "100vw", alignItems: "center", justifyContent: "center", background: T.bg }}>
      <div style={{ color: T.text3, fontSize: 13 }}>Loading…</div>
    </div>
  );

  if (!user) return <AuthPage />;
  if (needsPasswordSetup) return <SetPasswordPage />;

  const renderView = () => {
    // Check module permissions (settings and dashboard always allowed)
    const isBlocked = allowedModules && !isAdmin && active !== "dashboard" && active !== "settings" && active !== "spend_request" && active !== "inbox" && (
      allowedModules?.mode === "allow" ? !allowedModules.allowed.includes(active) :
      allowedModules?.mode === "block" ? allowedModules.perms[active] === false :
      Array.isArray(allowedModules) ? !allowedModules.includes(active) : false
    );
    if (isBlocked) {
      return <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: T.text3, flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 32 }}>🔒</div>
        <div style={{ fontSize: 14 }}>You don't have access to this module</div>
        <div style={{ fontSize: 12 }}>Contact your admin to request access</div>
      </div>;
    }
    switch (active) {
      case "dashboard": return <DashboardView setActive={navigateTo} showUnits={!isExternal && (!allowedModules || (allowedModules.mode === "allow" ? allowedModules.allowed.includes("erp") : !allowedModules.blocked.includes("erp")))} />;
      case "projects": return projectsBeta && !isExternal
        ? <WorkView pendingTaskId={pendingTaskId} clearPendingTask={() => setPendingTaskId(null)} pendingProjectId={pendingProjectId} clearPendingProject={() => setPendingProjectId(null)} onClassic={(pid) => { if (typeof pid === "string") setPendingProjectId(pid); setProjectsBeta(false); }} onOpenDoc={(id) => { try { sessionStorage.setItem("helm_open_doc", id); } catch {} setActive("docs"); }} />
        : <ProjectsView pendingTaskId={pendingTaskId} clearPendingTask={() => setPendingTaskId(null)} pendingProjectId={pendingProjectId} clearPendingProject={() => setPendingProjectId(null)} onTryNew={isExternal ? undefined : () => { try { const pid = window.localStorage.getItem("helm_active_project"); if (pid) setPendingProjectId(pid); } catch {} setProjectsBeta(true); }} />;
      case "okrs": return <OKRsView />;
      case "scorecard": return <ScorecardView />;
      case "learning": return <LearningView modulePerms={allowedModules?.perms || {}} />;
      case "support": return <SupportView />;
      case "scoreboard": return <ScoreboardView2 />;
      case "messages": return <MessagesView />;
      case "docs": return <DocsView setActive={setActive} />;
      case "calendar": return <CalendarView />;
      case "calls": return <CallsView />;
      case "campaigns": return <CampaignsView />;
      case "plm": return <PLMView navigateTo={navigateTo} navigateToProject={navigateToProject} />;
      case "erp": return <ERPView modulePerms={allowedModules?.perms || {}} pendingSubView={pendingSubView} clearPendingSubView={() => setPendingSubView(null)} />;
      case "wms": return <WMSView />;
      case "3pl_billing": return <ThreePLBillingView />;
      case "finance": return <FinanceView pendingSubView={pendingSubView} clearPendingSubView={() => setPendingSubView(null)} />;
      case "spend_request": return <FinanceView initialView="requests" embedded />;
      case "automation": return <AutomationView />;
      case "reports": return <ReportsView />;
      case "people": return <PeopleView />;
      case "inbox": return <InboxView setActive={navigateTo} />;
      case "activity": return <ActivityView setActive={setActive} />;
      case "settings": return <SettingsView isAdmin={isAdmin} allowedModules={allowedModules} />;
      case "ai-builder": return <AIBuilderView />;
      case "launches": return <PLMView navigateTo={navigateTo} navigateToProject={navigateToProject} initialView="dashboard" />;
      case "esign": return <ESignView />;
      default: return <DashboardView setActive={setActive} />;
    }
  };

  const activeNav = NAV_ITEMS.find(n => n.key === active);
  const viewTitle = activeNav?.label || "Home";
  const viewIcon = activeNav?.icon || "⬡";

  return (
    <ModalProvider>
    <>
      <style>{`
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body, #root { background: ${T.bg}; color: ${T.text}; }
        ::-webkit-scrollbar { width: 5px; height: 5px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${T.border2}; border-radius: 3px; }
        button:hover { opacity: 0.85; }
        @media print {
          html, body, #__next, #__next > * { height: auto !important; overflow: visible !important; background: #fff !important; display: block !important; }
          * { visibility: hidden !important; overflow: visible !important; }
          .print-root, .print-root * { visibility: visible !important; }
          .print-root { position: absolute !important; left: 0 !important; top: 0 !important; width: 100% !important; height: auto !important; overflow: visible !important; z-index: 99999 !important; background: #fff !important; }
          .print-root .no-print { display: none !important; }
        }
      `}</style>
      <div style={{ display: "flex", height: "100vh", width: "100vw", overflow: "hidden", background: T.bg }}>
        {/* Mobile sidebar backdrop */}
        {isMobile && sidebarOpen && <div className="sidebar-mobile-backdrop" onClick={() => setSidebarOpen(false)} />}
        {/* Sidebar - hidden on mobile unless toggled */}
        {(!isMobile || sidebarOpen) && (
          <div className={isMobile ? "sidebar-mobile-overlay" : ""}>
            <Sidebar active={active} setActive={(v) => { setActive(v); if (isMobile) setSidebarOpen(false); }} expanded={isMobile ? true : expanded} setExpanded={isMobile ? () => setSidebarOpen(false) : setExpanded} badges={badges} profile={profile} allowedModules={allowedModules} isAdmin={isAdmin} isExternal={isExternal} orgId={orgId} orgs={orgs} switchOrg={switchOrg} />
          </div>
        )}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", width: 0 }}>
          <div style={{ height: 44, borderBottom: `1px solid ${T.border}`, display: "flex", alignItems: "center", padding: isMobile ? "0 12px" : "0 20px", gap: isMobile ? 8 : 12, flexShrink: 0 }}>
            {/* Mobile hamburger */}
            {isMobile && (
              <button onClick={() => setSidebarOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", padding: 4, display: "flex", alignItems: "center" }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={T.text2} strokeWidth="2"><path d="M3 12h18M3 6h18M3 18h18"/></svg>
              </button>
            )}
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 14, color: T.text3 }}>{viewIcon}</span>
              <span style={{ fontSize: 13, fontWeight: 600 }}>{viewTitle}</span>
            </div>
            <div style={{ flex: 1 }} />
            <div onClick={() => setCmdOpen(true)} className="desktop-only" style={{ display: "flex", alignItems: "center", gap: 6, padding: "5px 12px", borderRadius: 6, background: T.surface2, border: `1px solid ${T.border}`, fontSize: 12, color: T.text3, cursor: "pointer" }}>
              ⌘K Search...
            </div>
            {/* Mobile search icon */}
            {isMobile && (
              <button onClick={() => setCmdOpen(true)} style={{ background: "none", border: "none", cursor: "pointer", padding: 4 }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={T.text3} strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
              </button>
            )}
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <NotificationBell setActive={setActive} />
              <span style={{ fontSize: 12, color: T.text2, fontWeight: 500 }}>{profile?.display_name || user?.email?.split("@")[0]}</span>
              <button onClick={signOut} title="Sign out" style={{ background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, cursor: "pointer", color: T.text3, fontSize: 11, padding: "5px 10px", fontWeight: 600 }}>Sign out</button>
            </div>
          </div>
          <div style={{ flex: 1, overflow: active === "dashboard" ? "hidden" : "auto" }}>
            <ChunkErrorBoundary>
              <Suspense fallback={<LazyFallback />}>
                {renderView()}
              </Suspense>
            </ChunkErrorBoundary>
          </div>
        </div>
      </div>
      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} setActive={navigateTo} />
      {globalToast && (
        <div style={{ position:"fixed", bottom:24, left:"50%", transform:"translateX(-50%)", padding:"12px 24px", borderRadius:10,
          background:globalToast.color, color:"#fff", fontSize:13, fontWeight:600, zIndex:9999,
          boxShadow:"0 4px 20px #00000050", whiteSpace:"nowrap", pointerEvents:"none",
          animation:"slideUp 0.2s ease" }}>
          {globalToast.msg}
        </div>
      )}
      {showShortcuts && (
        <div style={{ position: "fixed", inset: 0, zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center" }} onClick={() => setShowShortcuts(false)}>
          <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.5)" }} />
          <div onClick={e => e.stopPropagation()} style={{ position: "relative", width: 420, background: T.surface, borderRadius: 14, border: `1px solid ${T.border}`, padding: 28, boxShadow: "0 20px 60px rgba(0,0,0,0.5)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
              <h2 style={{ fontSize: 18, fontWeight: 800 }}>Keyboard Shortcuts</h2>
              <button onClick={() => setShowShortcuts(false)} style={{ background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 6, cursor: "pointer", color: T.text3, width: 28, height: 28, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12 }}>×</button>
            </div>
            {[
              { keys: "⌘ K", desc: "Open command palette" },
              { keys: "?", desc: "Show keyboard shortcuts" },
              { keys: "1-9", desc: "Switch to module by number" },
              { keys: "G D", desc: "Go to Dashboard" },
              { keys: "G P", desc: "Go to Projects" },
              { keys: "G O", desc: "Go to OKRs" },
              { keys: "G M", desc: "Go to Messages" },
              { keys: "G C", desc: "Go to Calendar" },
              { keys: "G R", desc: "Go to Reports" },
              { keys: "G S", desc: "Go to Settings" },
              { keys: "Esc", desc: "Close panel / modal / cancel" },
            ].map(s => (
              <div key={s.keys} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderBottom: `1px solid ${T.border}` }}>
                <span style={{ fontSize: 13, color: T.text2 }}>{s.desc}</span>
                <kbd style={{ padding: "3px 10px", borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface2, fontSize: 11, color: T.text3, fontFamily: "monospace", fontWeight: 600 }}>{s.keys}</kbd>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
    </ModalProvider>
  );
}
