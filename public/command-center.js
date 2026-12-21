// Copyright © 2026 FENRIR LLC. All rights reserved.
// Read-only presentation adapter for the existing Playbook session endpoint.
// The Worker and each application retain authority over protected operations.

const UNAVAILABLE = {
  state: "unavailable",
  label: "Unavailable",
  message: "Session status unavailable. Open the existing application to check your sign-in."
};
const UNCHECKED = {
  state: "unchecked",
  label: "Not checked",
  message: "Not checked. Check this site's existing sign-in when you're ready."
};

/**
 * Map one same-origin server response to a limited display observation.
 * The only known current session belongs to this Playbook hostname. No
 * provider IDs, private fields, roles, authority or cross-app grants are
 * returned. Unknown or contradictory flags are displayed as unavailable.
 */
export function sessionPresentation(payload) {
  if (!payload || payload.ok !== true ||
      typeof payload.authenticated !== "boolean") return { ...UNAVAILABLE };
  for (const flag of ["recovery", "mfaPending", "mfaEnabled"]) {
    if (payload[flag] !== undefined && typeof payload[flag] !== "boolean") {
      return { ...UNAVAILABLE };
    }
  }
  if (!payload.authenticated) {
    if (payload.recovery || payload.mfaPending) return { ...UNAVAILABLE };
    return {
      state: "signed-out", label: "No session",
      message: "No active sign-in recognized on this site. Open Playbook Studio to sign in. Academy checks its own session."
    };
  }
  if (!payload.user || typeof payload.user.id !== "string" || !payload.user.id.trim()) {
    return { ...UNAVAILABLE };
  }
  if (payload.recovery === true) {
    return {
      state: "recovery", label: "Recovery session",
      message: "A recovery session is present. Complete account recovery in the existing application."
    };
  }
  if (payload.mfaPending === true) {
    return {
      state: "mfa-pending", label: "Verification pending",
      message: "Additional verification is required. Open the existing application to continue."
    };
  }
  return {
    state: "recognized", label: "Playbook sign-in recognized",
    message: payload.mfaEnabled !== true
      ? "Existing application sign-in recognized. Shared identity assurance is not active in this response."
      : "Existing application sign-in recognized. App permissions and family relationships remain managed by each application."
  };
}

// Preserve the existing message adapter for current consumers and tests.
export function sessionMessage(payload) {
  return sessionPresentation(payload).message;
}

/**
 * Check the existing session only on request. Discard a response if the
 * page is hidden or navigated away from while it is outstanding. A badge
 * is a point-in-time observation. It is never persisted or used to permit
 * navigation, sign-in, training, or another resource operation.
 */
export function attachSessionCheck(document, fetchSession, window) {
  const button = document.getElementById("check-session");
  const status = document.getElementById("session-status");
  const label = document.getElementById("session-label");
  if (!button || !status) return;
  let generation = 0;
  const display = observation => {
    status.textContent = observation.message;
    if (label) {
      label.textContent = observation.label;
      label.dataset.state = observation.state;
    }
  };
  const reset = () => {
    generation++;
    button.disabled = false;
    display(UNCHECKED);
  };
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", event => { if (event.persisted) reset(); });
  document.addEventListener?.("visibilitychange", () => {
    if (document.visibilityState === "hidden") reset();
  });
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    const requestGeneration = ++generation;
    button.disabled = true;
    display({ state: "checking", label: "Checking", message: "Checking existing sign-in…" });
    try {
      const response = await fetchSession("/api/auth/session", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      const payload = response.ok ? await response.json() : null;
      if (generation === requestGeneration) display(sessionPresentation(payload));
    } catch {
      if (generation === requestGeneration) display(UNAVAILABLE);
    } finally {
      if (generation === requestGeneration) button.disabled = false;
    }
  });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  attachSessionCheck(document, window.fetch.bind(window), window);
}
