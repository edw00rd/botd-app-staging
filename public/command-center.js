// Copyright © 2026 FENRIR LLC. All rights reserved.
// Presentation-only adapter. The existing Worker owns authentication and
// authorization; this module never creates a session, a role, or an entitlement.

const UNAVAILABLE = "Session status unavailable. Open the existing application to check your sign-in.";

/**
 * Interpret the existing same-origin session response conservatively.
 * Never expose provider IDs, email, session tokens, roles, or family data.
 * A recognized app session is not a claim of cross-app SSO or authority.
 */
export function sessionMessage(payload) {
  if (!payload || payload.ok !== true) return UNAVAILABLE;
  if (payload.recovery === true) {
    return "A recovery session is present. Complete account recovery in the existing application.";
  }
  if (payload.mfaPending === true) {
    return "Additional verification is required. Open the existing application to continue.";
  }
  if (payload.authenticated === false) {
    return "No active sign-in recognized on this site. Open Playbook Studio or Academy to sign in there.";
  }
  if (payload.authenticated !== true || !payload.user || typeof payload.user.id !== "string" || !payload.user.id) {
    return UNAVAILABLE;
  }
  if (payload.mfaEnabled !== true) {
    return "Existing application sign-in recognized. Shared identity assurance is not active in this response.";
  }
  return "Existing application sign-in recognized. App permissions and family relationships remain managed by each application.";
}

/**
 * Check only on an explicit click, using the existing host's HttpOnly session.
 * No custom credential flow, cross-origin requests, persistent client state,
 * background polling or browser-side authority. Discard stale page responses.
 */
export function attachSessionCheck(document, fetchSession, window) {
  const button = document.getElementById("check-session");
  const status = document.getElementById("session-status");
  if (!button || !status) return;
  let generation = 0;
  const reset = () => {
    generation++;
    button.disabled = false;
    status.textContent = "Not checked. Check this site's existing sign-in when you're ready.";
  };
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", event => { if (event.persisted) reset(); });
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    const requestGeneration = ++generation;
    button.disabled = true;
    status.textContent = "Checking existing sign-in…";
    try {
      const response = await fetchSession("/api/auth/session", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      const payload = response.ok ? await response.json() : null;
      if (generation === requestGeneration) status.textContent = sessionMessage(payload);
    } catch {
      if (generation === requestGeneration) status.textContent = UNAVAILABLE;
    } finally {
      if (generation === requestGeneration) button.disabled = false;
    }
  });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  attachSessionCheck(document, window.fetch.bind(window), window);
}
