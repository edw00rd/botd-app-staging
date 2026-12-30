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
  verified: { label: "Sign-in verified", message: "Heimdall accepted this site's session. Your workshop checks your identity separately." },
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

// The deployed Command Center has only a button and a status message.
// A manual check is informational. It never navigates, polls or requests
// credentials. Ignore completions from a previous page or visibility cycle.
function attachPortalStatus(doc, fetchSession, win, button, status, label) {
  let generation = 0;
  function show(observation) {
    status.textContent = observation.message;
    if (label) {
      // Older portal scripts only update the message. Reveal the badge only when synchronized.
      label.hidden = false;
      label.textContent = observation.label;
      label.dataset.state = observation.state;
    }
  }
  function reset() {
    generation++;
    button.disabled = false;
    show(UNCHECKED);
  }
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    const current = ++generation;
    button.disabled = true;
    show({ state: "checking", label: "Checking", message: "Checking existing sign-in…" });
    try {
      const response = await fetchSession("/api/auth/session", {
        method: "GET", credentials: "same-origin", cache: "no-store",
        redirect: "error", headers: { Accept: "application/json" }
      });
      const payload = response.ok ? await response.json() : null;
      if (current === generation) show(sessionPresentation(payload));
    } catch {
      if (current === generation) show(UNAVAILABLE);
    } finally {
      if (current === generation) button.disabled = false;
    }
  });
  win.addEventListener("pagehide", reset);
  win.addEventListener("pageshow", event => { if (event.persisted) reset(); });
  doc.addEventListener?.("visibilitychange", () => {
    if (doc.visibilityState === "hidden") reset();
  });
  reset();
}

/**
 * Bind the sign-in form to a fixed same-origin endpoint. Never store credentials,
 * automatically retry sign-in, infer access from a successful POST, or let a
 * stale page response show authenticated state. The response to GET is a
 * display observation only, not an authorization grant.
 */
export function attachSessionCheck(document, fetchSession, window) {
  const get = id => document.getElementById(id);
  const button = get("check-session"), status = get("session-status"), label = get("session-label");
  const form = get("front-door-form"), email = get("front-door-email"), password = get("front-door-password");
  const submit = get("front-door-submit"), error = get("front-door-error"), next = get("front-door-continue");
  const enter = get("enter-saikujo");
  if (!button || !status) return;
  if (!form && !enter) return attachPortalStatus(document, fetchSession, window, button, status, label);
  // An incomplete gate must never fall back to the legacy status endpoint.
  if (![label, form, email, password, submit, error, next].every(Boolean)) return;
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
    if (enter) {
      if (observation.state === "mfa-pending") {
        next.href = "/?from=heimdall";
        next.textContent = "Verify with your authenticator";
      }
      if (observation.state === "recovery") next.href = "/account-recovery?from=heimdall";
      if (canSignIn) {
        status.textContent = window.location?.search === "?reset=complete" ? "Password changed. Sign in again."
          : window.location?.search === "?confirmed=1" ? "Email confirmed. Sign in to continue."
          : "Sign in or create your account.";
      }
      const clear = get("clear-session");
      if (clear) clear.hidden = !["denied", "session-unavailable"].includes(observation.state);
    }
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
    else if (enter) void checkCurrent();
  });
  reset();
  if (enter) void checkCurrent();
}

// Keep the review in memory for this visible workshop only. Once the user
// submits, a lost response requires reconciliation before another attempt.
export function attachFamilyReview(doc, send, win) {
  const get = id => doc.getElementById(id);
  const panel = get("family-review");
  if (!panel || panel.hidden) return;
  const preview = get("family-preview");
  const confirm = get("family-confirm");
  const cancel = get("family-cancel");
  const list = get("family-names");
  const status = get("family-result");
  let generation = 0;
  let review = null;
  let submitted = false;
  function reset() {
    generation++;
    review = null;
    list.replaceChildren();
    cancel.hidden = confirm.hidden = true;
    preview.disabled = submitted;
    status.textContent = submitted ? "Check enrollment status before trying again." : "";
  }
  async function run(action) {
    const write = action === "confirm";
    if (submitted || doc.visibilityState === "hidden" ||
        (write ? !review : preview.disabled)) return;
    const payload = write ? {action, review} : {action};
    submitted = write;
    reset();
    const current = generation;
    preview.disabled = true;
    status.textContent = write ? "Submitting your family…" : "Checking profiles…";
    try {
      const response = await send("/api/bifrost/family", {
        method:"POST", cache:"no-store", credentials:"same-origin", redirect:"error",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload)
      });
      const data = response.ok ? await response.json() : null;
      if (current !== generation) return;
      if (write && data?.state === "pending-review") {
        status.textContent = "Profiles linked. Guardian verification is pending.";
        return;
      }
      if (!write && data?.state === "review" && typeof data.review === "string" &&
          /^[a-f0-9]{64}$/.test(data.review) && Array.isArray(data.names) &&
          data.names.length === 3 && data.names.every(n => typeof n === "string" && n.trim())) {
        for (const name of data.names) {
          const item = doc.createElement("li");
          item.textContent = name;
          list.append(item);
        }
        review = data.review;
        confirm.hidden = cancel.hidden = false;
        status.textContent = "Only continue if all three profiles are yours to manage.";
        return;
      }
    } catch { /* Do not surface provider errors or repeat the request. */ }
    if (current !== generation) return;
    reset();
    if (!submitted) status.textContent = "Family review is unavailable. Check your sign-in.";
  }
  preview.addEventListener("click", () => run("preview"));
  confirm.addEventListener("click", () => run("confirm"));
  cancel.addEventListener("click", reset);
  doc.addEventListener("visibilitychange", reset);
  win.addEventListener("pagehide", reset);
  get("saikujo-signout").addEventListener("click", reset);
  return reset;
}

/** Use the existing sign-out endpoint; never fabricate successful logout. */
export function attachSaikujo(document, fetchSession, window) {
  const workshop = document.getElementById("saikujo-signout");
  const button = workshop || document.getElementById("clear-session");
  const status = document.getElementById(workshop ? "saikujo-status" : "session-status");
  if (!button || !status) return;
  const clearFamily = workshop && attachFamilyReview(document, fetchSession, window);
  let busy = false;
  const link = workshop && document.getElementById("identity-panel")?.hidden
    ? document.getElementById("link-status") : null;
  // Discard a late answer after sign-out or a change of tab/account.
  let revision = 0;
  // Restore direct navigation on account changes. A positive link only
  // selects the route. The Worker rechecks the current session on click.
  function selectLaunchRoutes(linked) {
    const academy = document.getElementById("launch-academy");
    const studio = document.getElementById("launch-studio");
    if (academy) academy.href = linked ? "/api/bifrost/launch/academy" : "https://academy.botdhockey.com/";
    if (studio) studio.href = linked ? "/api/bifrost/launch/studio" : "/";
  }
  function clearLink() {
    if (clearFamily) clearFamily();
    selectLaunchRoutes(false);
    revision++;
    if (link) link.textContent = "Checking your account link…";
  }
  async function refreshLink() {
    if (!link || busy || document.visibilityState === "hidden") return;
    const current = ++revision;
    let linked = false;
    try {
      const response = await fetchSession("/api/bifrost/link-status", {
        credentials:"same-origin", cache:"no-store", redirect:"error"
      });
      linked = response.ok && (await response.json())?.state === "linked";
    } catch { /* A failed lookup says nothing about whether a link exists. */ }
    if (current !== revision) return;
    selectLaunchRoutes(linked);
    link.textContent = linked
      ? "Your adult account is linked to Yggdrasil."
      : "We couldn’t confirm your link. Reload to check again.";
  }
  if (link) {
    window.addEventListener("pagehide", clearLink);
    void refreshLink();
  }
  // A tab can request a recheck but it cannot establish an identity.
  const channel = window.BroadcastChannel ? new window.BroadcastChannel("botd-gate") : null;
  async function recheck() {
    if (!workshop || busy) return;
    clearLink();
    try {
      const response = await fetchSession(FRONT_DOOR, {
        credentials: "same-origin", cache: "no-store", redirect: "error"
      });
      const result = response.ok ? await response.json() : null;
      if (result?.ok === true && result.state === "verified") return refreshLink();
    } catch { /* Re-enter the gate on uncertain status. */ }
    window.location.replace("/heimdall");
  }
  if (channel) channel.onmessage = event => {
    if (event.data === "signed-out") void recheck();
  };
  if (workshop) document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void recheck();
    else clearLink();
  });
  button.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    clearLink();
    status.textContent = "Signing out…";
    try {
      const response = await fetchSession("/api/auth/signout", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
        headers: { Accept: "application/json", "Content-Type": "application/json" }, body: "{}"
      });
      const payload = response.ok ? await response.json() : null;
      if (payload?.ok !== true) throw new Error("Sign-out not confirmed");
      channel?.postMessage("signed-out");
      window.location.replace("/heimdall");
    } catch {
      status.textContent = "Sign-out could not be confirmed. Try again.";
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
  // A restored workshop must always revalidate the session and
  // re-enter the Worker gate rather than display a stale authenticated shell.
  window.addEventListener("pageshow", event => {
    if (workshop && event.persisted) window.location.replace("/saikujo");
  });
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  attachSessionCheck(document, window.fetch.bind(window), window);
  attachSaikujo(document, window.fetch.bind(window), window);
}

// Keep registration data in this page only. Confirmation never supplies
// ordinary session cookies. Heimdall checks the subsequent sign-in afresh.
function attachRegistration(doc, win) {
  const get = id => doc.getElementById(id);
  const form = get("gate-register");
  if (!form) return;
  const confirm = get("gate-confirm");
  const status = get("registration-status");
  let busy = false;
  let email = "";
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const verifying = event.currentTarget === confirm;
    const password = get("register-password");
    const repeat = get("register-repeat");
    const code = get("register-code");
    if (!verifying && password.value !== repeat.value) {
      status.textContent = "The passwords do not match.";
      return;
    }
    if (!verifying && ([...password.value].length < 15 || new TextEncoder().encode(password.value).length > 72)) {
      status.textContent = "Use at least 15 characters and at most 72 UTF-8 bytes.";
      return;
    }
    if (!verifying) email = get("register-email").value.trim();
    const body = verifying ? { email, code: code.value }
      : { email, password: password.value, acceptTerms: get("register-terms").checked };
    password.value = repeat.value = code.value = "";
    busy = true;
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    status.textContent = "Checking…";
    try {
      const result = await win.fetch(verifying ? "/api/bifrost/confirm" : "/api/bifrost/register", {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      });
      if (!result.ok || (await result.json()).ok !== true) throw Error();
      if (verifying) return win.location.replace("/heimdall?confirmed=1");
      form.hidden = true;
      confirm.hidden = false;
      status.textContent = "Check your email for the confirmation code.";
    } catch {
      status.textContent = verifying ? "Could not confirm. Check your email code or return to sign-in."
        : "Could not complete registration. Check your details or return to sign-in.";
    } finally {
      busy = false;
      button.disabled = false;
    }
  }
  form.addEventListener("submit", submit);
  confirm.addEventListener("submit", submit);
  win.addEventListener("pagehide", () => { form.reset(); confirm.reset(); email = ""; });
  win.addEventListener("pageshow", e => { if (e.persisted) win.location.replace("/heimdall"); });
}

if (typeof document !== "undefined") attachRegistration(document, window);

// A permit is tied to the current server session. Never persist its challenge,
// send a person ID, or automatically retry an uncertain enrollment.
// Never cache personal fields. Invalidate late responses on account changes,
// page suspension and sign-out. A failed save is never silently replayed.
function privateProfile(doc, win) {
  const panel = doc.getElementById("private-profile");
  if (!panel) return null;
  const get = id => doc.getElementById("profile-" + id);
  const form = get("form"), status = get("status"), reload = get("reload");
  const name = get("name"), position = get("position"), shoots = get("shoots");
  let generation = 0, saved = null;
  function clear() {
    generation++;
    saved = null;
    form.reset();
    panel.hidden = form.hidden = reload.hidden = true;
    status.textContent = "";
  }
  function render() {
    name.value = saved.name ?? "";
    position.value = saved.position ?? "";
    shoots.value = saved.shoots ?? "";
    get("save").textContent = saved.name ? "Save changes" : "Create profile";
    form.hidden = false;
  }
  async function sync(write) {
    const current = ++generation;
    const body = write ? JSON.stringify({version:saved.version, name:name.value.trim(),
      position:position.value, shoots:shoots.value}) : undefined;
    panel.hidden = false;
    reload.hidden = true;
    for (const field of form.elements) field.disabled = true;
    status.textContent = write ? "Saving…" : "Loading profile…";
    try {
      const response = await win.fetch("/api/bifrost/profile", {
        method:write ? "POST" : "GET", credentials:"same-origin", redirect:"error",
        cache:"no-store", headers:{"Content-Type":"application/json"}, body
      });
      const data = response.ok ? await response.json() : null;
      if (current !== generation) return;
      if (response.status === 400 && write) {
        status.textContent = "Use 1–48 characters without angle brackets or hidden formatting.";
        return;
      }
      if (!data?.ok || !data.version) {
        throw new Error(response.status === 409 ? "conflict" : "unavailable");
      }
      saved = data;
      render();
      status.textContent = write ? "Profile saved." : "";
    } catch (error) {
      if (current !== generation) return;
      saved = null;
      form.reset();
      form.hidden = true;
      reload.hidden = false;
      status.textContent = error.message === "conflict" ? "Your session or profile changed. Reload before editing."
        : write ? "Save unconfirmed. Reload to check." : "Profile unavailable. Check your sign-in.";
    } finally {
      if (current === generation) for (const field of form.elements) field.disabled = false;
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (saved && !get("save").disabled) void sync(true);
  });
  form.addEventListener("input", () => { status.textContent = "Unsaved changes."; });
  get("cancel").addEventListener("click", () => { render(); status.textContent = "Changes discarded."; });
  reload.addEventListener("click", () => { void sync(false); });
  doc.getElementById("saikujo-signout").addEventListener("click", clear);
  if (win.BroadcastChannel) {
    const channel = new win.BroadcastChannel("botd-gate");
    channel.onmessage = event => { if (event.data === "signed-out") clear(); };
  }
  return { clear, load: () => sync(false) };
}

export function attachAdultIdentity(doc, win) {
  const panel = doc.getElementById("identity-panel");
  if (!panel || panel.hidden) return;
  const status = doc.getElementById("identity-state");
  const enroll = doc.getElementById("identity-enroll");
  const check = doc.getElementById("identity-check");
  const consent = doc.getElementById("identity-consent");
  const accept = doc.getElementById("identity-accept");
  const cancel = doc.getElementById("identity-cancel");
  // A mixed-version page must never skip the confirmation step.
  if (!consent || !accept || !cancel) return;
  let generation = 0;
  const profile = doc.getElementById("private-profile")?.dataset.enabled === "1" ? privateProfile(doc, win) : null;
  let challenge = null;
  function clear() {
    generation++;
    profile?.clear();
    challenge = null;
    consent.hidden = true;
    enroll.hidden = true;
    check.disabled = false;
    status.textContent = "Check your enrollment.";
  }
  async function observe(write) {
    if (check.disabled || (write && !challenge)) return;
    const body = write ? JSON.stringify({challenge}) : undefined;
    clear();
    const current = generation;
    check.disabled = true;
    status.textContent = write ? "Linking your account…" : "Checking your identity…";
    try {
      const result = await win.fetch("/api/bifrost/identity", {
        method: write ? "POST" : "GET", credentials: "same-origin", redirect: "error", cache: "no-store",
        headers: {"Content-Type":"application/json"}, body
      });
      const data = result.ok ? await result.json() : null;
      if (current !== generation) return;
      if (data?.ok && data.state === "linked") {
        void profile?.load();
        status.textContent = "Your adult account is linked to Yggdrasil.";
      } else if (!write && data?.ok && data.state === "eligible" && data.challenge) {
        challenge = data.challenge;
        status.textContent = "Your account is eligible. Review the link before you decide.";
        enroll.hidden = false;
      } else throw Error();
    } catch {
      if (current === generation) status.textContent = write
        ? "Link could not be confirmed. Check enrollment again."
        : "Enrollment unavailable. A fresh sign-in and pilot approval may be required.";
    } finally {
      if (current === generation) check.disabled = false;
    }
  }
  // Only an explicit confirmation may consume the session-bound challenge.
  enroll.addEventListener("click", () => {
    if (!challenge || check.disabled) return;
    enroll.hidden = true;
    consent.hidden = false;
    cancel.focus();
  });
  cancel.addEventListener("click", () => {
    clear();
    check.focus();
  });
  accept.addEventListener("click", () => {
    if (!consent.hidden) void observe(true);
  });
  check.addEventListener("click", () => observe(false));
  win.addEventListener("pagehide", clear);
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "hidden") clear();
    else void observe(false);
  });
  void observe(false);
}
if (typeof document !== "undefined") attachAdultIdentity(document, window);

// The hearth is a local pause. Keep only a step number in this closure.
// No journal, analytics, network calls or timers. Leaving resets the scene.
export function attachHearth(doc) {
  const dialog = doc.getElementById("pause-room");
  const sit = doc.getElementById("sit");
  if (!dialog || !sit) return;
  if (typeof dialog.showModal !== "function") {
    sit.hidden = true;
    return;
  }
  const prompt = doc.getElementById("pause-prompt");
  const next = doc.getElementById("pause-next");
  const steps = [
    "Baku stirs beside the fire. Take a breath. What’s still weighing on you after today?",
    "Picture the smoke curling up through the branches. What can you leave here tonight?",
    "The embers settle. What’s one small thing you want to try next time you step onto the ice?"
  ];
  let step = 0;
  function render() {
    prompt.textContent = steps[step];
    next.textContent = step === steps.length - 1 ? "Return to your workshop" : "Continue";
  }
  sit.addEventListener("click", () => {
    step = 0;
    render();
    dialog.showModal();
  });
  next.addEventListener("click", () => {
    if (step === steps.length - 1) return dialog.close();
    step++;
    render();
  });
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState === "hidden" && dialog.open) dialog.close();
  });
}

if (typeof document !== "undefined") attachHearth(document);
