// Client for the R&D Advisor on helm-api (/rd-advisor). It authenticates with the
// user's session token and reads Helm data as that user.
import { HELM_API_BASE } from "./backend";
import { supabase } from "./supabase";

export async function askAdvisor(body) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return { success: false, error: "Session expired. Refresh the page and try again." };
  try {
    const res = await fetch(`${HELM_API_BASE}/rd-advisor`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ success: false, error: `The advisor returned ${res.status}` }));
    if (!res.ok && data.success !== false) return { success: false, error: data.error || `The advisor returned ${res.status}` };
    return data;
  } catch (e) {
    return { success: false, error: String(e?.message || e) };
  }
}

// PLM copilot on helm-api (/plm-copilot): plans, intake briefs and sourcing runs.
// Each run is saved in plm_agent_runs by the server, so callers may forget the promise.
export async function callCopilot(body) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return { success: false, error: "Session expired. Refresh the page and try again." };
  try {
    const res = await fetch(`${HELM_API_BASE}/plm-copilot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ success: false, error: `The copilot returned ${res.status}` }));
    if (!res.ok && data.success !== false) return { success: false, error: data.error || `The copilot returned ${res.status}` };
    return data;
  } catch (e) {
    return { success: false, error: String(e?.message || e) };
  }
}

// Review intelligence on helm-api (/plm-reviews): suggest, research, analyze, opps, bv_sync.
export async function callReviews(body) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return { success: false, error: "Session expired. Refresh the page and try again." };
  try {
    const res = await fetch(`${HELM_API_BASE}/plm-reviews`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({ success: false, error: `Reviews returned ${res.status}` }));
    return data;
  } catch (e) { return { success: false, error: String(e?.message || e) }; }
}

// Admin: what to paste into Gorgias's HTTP integration (URL, header, body).
export async function getSupportHookInfo() {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return { success: false, error: "Session expired. Refresh the page and try again." };
  try {
    const res = await fetch(`${HELM_API_BASE}/plm-support-hook-info`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: "{}" });
    if (res.status === 403) return { success: false, error: "Only Helm admins can see the Gorgias setup details." };
    return await res.json().catch(() => ({ success: false, error: `Setup details returned ${res.status}` }));
  } catch (e) { return { success: false, error: String(e?.message || e) }; }
}

// Lab reports on helm-api (/plm-lab): extract { pdf_base64, file_name, program_id? }.
export async function callLab(body) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return { success: false, error: "Session expired. Refresh the page and try again." };
  try {
    const res = await fetch(`${HELM_API_BASE}/plm-lab`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    if (res.status === 413) return { success: false, error: "That PDF is too large to read (20 MB limit)." };
    return await res.json().catch(() => ({ success: false, error: `Lab reader returned ${res.status}` }));
  } catch (e) { return { success: false, error: String(e?.message || e) }; }
}

// Program work on helm-api (/plm-work): linked project, stage checklist, suggested tasks.
export async function callWork(body) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  if (!token) return { success: false, error: "Session expired. Refresh the page and try again." };
  try {
    const res = await fetch(`${HELM_API_BASE}/plm-work`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return await res.json().catch(() => ({ success: false, error: `Program work returned ${res.status}` }));
  } catch (e) { return { success: false, error: String(e?.message || e) }; }
}
