// Copyright © 2026 FENRIR LLC. All rights reserved.
// Bifröst front door — existing Heimdall password flow, staging review only.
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
    // The held Worker returns authenticated:false for MFA pending.
    if (payload.mfaPending === true && payload.mfaEnabled === true && !payload.recovery) {
      return { state: "mfa-pending", label: "Verification pending",
        message: "Additional verification is required. Open the existing application to continue." };
    }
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

const FRONT_DOOR = "/api/bifrost/front-door";
const observations = Object.freeze({
  "signed-out": { label: "Sign in", message: "Use your existing B.O.T.D. account. No new account is needed." },
  verified: { label: "Sign-in verified", message: "Heimdall accepted this site's session. Your Yggdrasil identity is not yet connected." },
  "mfa-pending": { label: "Verification required", message: "Complete two-step verification in the existing secure flow, then return here and check sign-in." },
  recovery: { label: "Recovery in progress", message: "Finish or cancel account recovery before signing in." },
  denied: { label: "Access not verified", message: "This session cannot enter Command Center. Use the existing account security flow." },
  "session-unavailable": { label: "Session unavailable", message: "Your existing credentials could not be verified. Use Playbook Studio to resolve the session; saved work is not changed." }
});

/** Only exact, server-defined states can make the sign-in form available. */
export function frontDoorPresentation(payload) {
  if (payload?.ok !== true || typeof payload.state !== "string" || !Object.hasOwn(observations, payload.state)) return { ...UNAVAILABLE };
  return { ...observations[payload.state], state: payload.state };
}

/**
 * Bind the portal to a fixed same-origin endpoint. Never store credentials,
 * automatically retry sign-in, infer access from a successful POST, or let a
 * stale page response show authenticated state. The response to GET is a
 * display observation only, not an authorization grant.
 */
export function attachSessionCheck(document, fetchSession, window) {
  const get = id => document.getElementById(id);
  const button = get("check-session"), status = get("session-status"), label = get("session-label");
  const form = get("front-door-form"), email = get("front-door-email"), password = get("front-door-password");
  const submit = get("front-door-submit"), error = get("front-door-error"), next = get("front-door-continue");
  if (![button, status, label, form, email, password, submit, error, next].every(Boolean)) return;
  const enter = get("enter-saikujo");
  let generation = 0;
  let busy = false;
  let canSignIn = false;

  const display = (observation, enabled = false) => {
    status.textContent = observation.message;
    label.textContent = observation.label;
    label.dataset.state = observation.state;
    canSignIn = enabled && observation.state === "signed-out";
    form.hidden = !canSignIn;
    email.disabled = password.disabled = submit.disabled = !canSignIn || busy;
    next.hidden = !enabled || !["mfa-pending", "recovery", "denied", "session-unavailable"].includes(observation.state);
    next.href = observation.state === "recovery" ? "/account-recovery" : "/";
    next.textContent = observation.state === "recovery" ? "Continue account recovery" : "Continue in Playbook Studio";
    if (enter) enter.hidden = !enabled || observation.state !== "verified";
    if (!canSignIn) password.value = "";
  };
  const setError = message => {
    error.hidden = !message;
    error.textContent = message;
  };
  const reset = () => {
    generation++;
    email.value = password.value = "";
    setError("");
    display(UNCHECKED);
    button.disabled = busy;
  };
  const begin = () => {
    busy = true;
    button.disabled = true;
    email.disabled = password.disabled = submit.disabled = true;
    setError("");
    return ++generation;
  };
  const end = () => {
    busy = false;
    button.disabled = false;
    email.disabled = password.disabled = submit.disabled = !canSignIn;
  };

  /** Read current status; disabled review retains the existing legacy checker. */
  async function check(requestGeneration) {
    display({ state: "checking", label: "Checking", message: "Checking existing sign-in…" });
    const options = { method: "GET", credentials: "same-origin", cache: "no-store",
      redirect: "error", headers: { Accept: "application/json" } };
    const response = await fetchSession(FRONT_DOOR, options);
    const payload = response.ok ? await response.json() : null;
    if (generation !== requestGeneration) return;
    if (payload?.ok === true && payload.state === "disabled") {
      if (enter) {
        display({ state: "disabled", label: "Unavailable", message: "Heimdall is not enabled." });
        return;
      }
      const legacy = await fetchSession("/api/auth/session", options);
      const data = legacy.ok ? await legacy.json() : null;
      if (generation === requestGeneration) display(sessionPresentation(data));
      return;
    }
    display(frontDoorPresentation(payload), true);
    // Dedicated Heimdall only: fresh server observation, then a second
    // server-side gate at Saikujō. The legacy portal retains manual checks.
    if (enter && payload?.ok === true && payload.state === "verified") {
      window.location.replace("/saikujo");
    }
  }

  async function checkCurrent() {
    if (busy) return;
    const current = begin();
    try {
      await check(current);
    } catch {
      if (generation === current) display(UNAVAILABLE);
    } finally {
      end();
    }
  }
  button.addEventListener("click", checkCurrent);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !canSignIn) return;
    const credentials = JSON.stringify({ email: email.value, password: password.value });
    const current = begin();
    // Remove the visible credential before awaiting the request. The values
    // are held only in this request body, never in browser storage or a URL.
    password.value = "";
    form.hidden = true;
    canSignIn = false;
    display({ state: "checking", label: "Signing in", message: "Checking your account with Heimdall…" });
    try {
      const response = await fetchSession(FRONT_DOOR, {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: credentials
      });
      if (generation !== current) return;
      // A lost or conflicting response is never retried automatically.
      // Check the cookie/session outcome, regardless of HTTP success.
      await check(current);
      if (generation === current && !response.ok) {
        setError(response.status === 429 ? "Too many attempts. Wait before trying again."
          : "Sign-in did not complete. Check the session status before trying again.");
      }
    } catch {
      if (generation === current) {
        display(UNAVAILABLE);
        setError("Sign-in outcome is uncertain. Check sign-in before trying again.");
      }
    } finally {
      end();
    }
  });
  window.addEventListener("pagehide", reset);
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      reset();
      if (enter) void checkCurrent();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") reset();
  });
  reset();
  if (enter) void checkCurrent();
}

/** Use the existing sign-out endpoint; never fabricate successful logout. */
export function attachSaikujo(document, fetchSession, window) {
  const button = document.getElementById("saikujo-signout");
  const status = document.getElementById("saikujo-status");
  if (!button || !status) return;
  let busy = false;
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    status.textContent = "Signing out…";
    try {
      const response = await fetchSession("/api/auth/signout", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
        headers: { Accept: "application/json", "Content-Type": "application/json" }, body: "{}"
      });
      const payload = response.ok ? await response.json() : null;
      if (payload?.ok !== true) throw new Error("Sign-out not confirmed");
      window.location.replace("/heimdall");
    } catch {
      status.textContent = "Sign-out could not be confirmed. Try again.";
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
  // The page contains no personal data, but a restored document must still
  // re-enter the Worker gate rather than display a stale authenticated shell.
  window.addEventListener("pageshow", event => {
    if (event.persisted) window.location.replace("/saikujo");
  });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  attachSessionCheck(document, window.fetch.bind(window), window);
  attachSaikujo(document, window.fetch.bind(window), window);
}
