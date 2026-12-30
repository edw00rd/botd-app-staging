import APP_HTML from "../private/app-v6.8.html.txt";
import { REGISTRATION_HTML, HEIMDALL_HTML, SAIKUJO_HTML } from "./heimdall-pages.js";

/*
 * B.O.T.D. Hockey Playbook Studio - shared access and billing worker
 * Copyright (c) 2026 FENRIR LLC. All rights reserved.
 * Proprietary software. No source-code license is granted.
 */


// One source revision is used in both environments. No implicit environment fallback.
const RELEASE_VERSION = "6.8.2"; // Saved-play compatibility and stable production baseline.
const STAGING_PREVIEW_VERSION = "7.0.0-preview.1";
const ENVIRONMENTS = Object.freeze({
  staging: {appUrl:"https://staging.botdhockey.com",supabaseUrl:"https://dolbsnodupgppvwnnlgd.supabase.co",live:false},
  production: {appUrl:"https://app.botdhockey.com",supabaseUrl:"https://stcobnlzdbkoakgvfaez.supabase.co",live:true},
});
function deployment(env) {
  const config = Object.hasOwn(ENVIRONMENTS, env.ENVIRONMENT) && ENVIRONMENTS[env.ENVIRONMENT];
  if (!config) throw new AppError(503,"environment_required","An explicit staging or production environment is required.");
  return config;
}
function assertEnvironmentIsolation(env) {
  const config=deployment(env);
  // The shared identity candidate is restricted to explicit staging review.
  if (config.live && env.FENRIR_SHARED_AUTH_REVIEW === "1") {
    throw new AppError(503, "review_mode_prohibited", "Shared identity review is staging-only.");
  }
  if (env.APP_URL?.replace(/\/$/, "") !== config.appUrl || env.SUPABASE_URL?.replace(/\/$/, "") !== config.supabaseUrl)
    throw new AppError(503,"environment_isolation_failed","Application and Supabase URLs must match the selected environment.");
}
function isLive(env) { return deployment(env).live; }
function environmentLabel(html, env) {
  if (isLive(env)) return html;
  return html.replace("<body", '<body data-botd-environment="staging"').replace(/(<body[^>]*>)/,
    '$1<div id="botdStagingBanner" role="status" style="position:fixed;bottom:0;left:0;right:0;z-index:2147483647;background:#ffdb4d;color:#111;text-align:center;font:700 12px/16px sans-serif;box-sizing:border-box;height:var(--botd-staging-banner-height,26px);padding:5px 4px calc(5px + env(safe-area-inset-bottom,0px));pointer-events:none">STAGING · TEST MODE · No live payments</div>');
}

const ACCESS_COOKIE = "__Host-botd_access";
const REFRESH_COOKIE = "__Host-botd_refresh";
const RECOVERY_COOKIE = "__Host-botd_recovery";
const COACH_PRO = "coach_pro";
const JSON_TYPE = "application/json; charset=utf-8";
const MAX_JSON_BYTES = 32_768;
const MAX_WEBHOOK_BYTES = 1_048_576;
const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;
const PAYMENT_GRACE_DAYS = 7;
const RECOVERY_COOKIE_MAX_AGE_SECONDS = 30 * 60;
const APP_ACCOUNT_ID_TOKEN = "__BOTD_ACCOUNT_ID__";

class AppError extends Error {
  constructor(status, code, message, expose = true) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.expose = expose;
  }
}

export default {
  async fetch(request, env, ctx) {
    const requestId = request.headers.get("cf-ray") || crypto.randomUUID();

    try {
      const response = await routeRequest(request, env, ctx);
      return addResponseHeaders(response, requestId);
    } catch (error) {
      const normalized = normalizeError(error);
      console.error("BOTD request failed", {
        requestId,
        status: normalized.status,
        code: normalized.code,
        message: normalized.message,
      });

      const response = jsonResponse(
        {
          ok: false,
          error: normalized.code,
          message: normalized.expose
            ? normalized.message
            : "The request could not be completed.",
          requestId,
        },
        normalized.status,
      );
      return addResponseHeaders(response, requestId);
    }
  },
};

async function routeRequest(request, env, ctx) {
  assertEnvironmentIsolation(env);
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  // Stripe webhooks are signature-verified and intentionally accepted before the
  // browser-host canonical redirect. This keeps billing delivery continuous while
  // the production hostname moves from launch.botdhockey.com to app.botdhockey.com.
  if (path === "/api/stripe/webhook") {
    if (request.method !== "POST") return methodNotAllowed(["POST"]);
    return handleStripeWebhook(request, env);
  }

  // Keep browser sessions on the configured production origin so secure cookies,
  // Supabase redirects, and Stripe return URLs never split across Worker hosts.
  if (env.APP_URL?.replace(/\/$/, "") === deployment(env).appUrl && url.origin !== getAppUrl(env)) {
    if (request.method === "GET" || request.method === "HEAD") {
      const canonical = new URL(`${path}${url.search}`, getAppUrl(env));
      return redirectResponse(canonical.toString());
    }
    throw new AppError(
      421,
      "canonical_host_required",
      "Use the configured B.O.T.D. application hostname for this request.",
    );
  }

  // Bifröst Command Center is a staging-only navigation/status prototype.
  // The existing app routes and authentication handlers retain ownership.
  // Guard the direct asset names too: static assets are otherwise public.
  let portalPath = path;
  try { portalPath = normalizePath(decodeURIComponent(path)); } catch { /* Preserve invalid path for normal routing. */ }
  const commandCenterAssets = {
    "/command-center": "/command-center.html",
    "/command-center.html": "/command-center.html",
    "/command-center.css": "/command-center.css",
    "/command-center.js": "/command-center.js",
  };
  if (Object.hasOwn(commandCenterAssets, portalPath)) {
    if (isLive(env)) return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed(["GET", "HEAD"]);
    return serveAssetAt(request, env, commandCenterAssets[portalPath], { cache: "no-store" });
  }

  // These pages are Worker-owned, not public assets. No static HTML alias
  // can bypass the ordinary-session assurance check for Saikujō.
  if (["/heimdall", "/heimdall/register", "/heimdall.html", "/saikujo", "/saikujo.html"].includes(portalPath)) {
    if (isLive(env)) return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed(["GET", "HEAD"]);
    return handleHeimdallPage(request, env, portalPath);
  }

  if (path === "/account-recovery" && sharedAuthReview(env)) {
    if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed(["GET", "HEAD"]);
    return serveAssetAt(request, env, "/account-recovery.html", { cache: "no-store" });
  }

  if (path === "/auth/confirm") {
    if (request.method !== "GET") return methodNotAllowed(["GET"]);
    return handleAuthConfirmation(request, env);
  }

  if (path === "/protected/app.html" || path === "/protected/app") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return methodNotAllowed(["GET", "HEAD"]);
    }
    return serveProtectedApplication(request, env);
  }

  if (path === "/protected/LICENSE.txt") {
    return serveAssetAt(request, env, "/LICENSE.txt", { cache: "public" });
  }

  if (path.startsWith("/api/")) {
    return routeApiRequest(request, env, ctx, path);
  }

  return servePublicAsset(request, env, path);
}

async function routeApiRequest(request, env, ctx, path) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: { Allow: "GET, POST, OPTIONS" },
    });
  }

  if (!["GET", "HEAD"].includes(request.method)) {
    assertSameOrigin(request);
  }

  if (path === "/api/devices" && request.method === "POST") return handleDeviceSession(request,env);
  if (path.startsWith("/api/cloud/")) {
    return handleCloudPlaybooks(request, env, path, {
      requireSession: async (req,e)=>{const session=await requireSession(req,e);if(!isLive(e)){if(!sameUserId(req.headers.get("X-BOTD-Account"),session.user.id))throw new AppError(409,"account_context_mismatch","Reload the application to use the current account.");await requireDeviceAccess(req,e,session,req.method!=="GET");}return session}, userHasCoachProAccess, assertSupabaseDataConfig,
      jsonResponseWithCookies, AppError,
    });
  }

  switch (`${request.method} ${path}`) {
    case "GET /api/health":
      return handleHealth(env);
    case "GET /api/auth/recovery/status":
    case "POST /api/auth/recovery/request":
    case "POST /api/auth/recovery/verify":
    case "POST /api/auth/recovery/mfa":
    case "POST /api/auth/recovery/reset":
    case "POST /api/auth/recovery/cancel":
      return handleSharedRecovery(request, env, path);
    case "GET /api/auth/mfa/status":
    case "POST /api/auth/mfa/enroll":
    case "POST /api/auth/mfa/verify":
      return handleMfaRequest(request, env, path);
    case "GET /api/bifrost/front-door":
    case "POST /api/bifrost/front-door":
      return handleBifrostFrontDoor(request, env);
    case "GET /api/auth/session":
      return handleSession(request, env);
    case "GET /api/bifrost/profile":
    case "POST /api/bifrost/profile":
      return handleMyProfile(request, env);
    case "GET /api/bifrost/launch/academy":
      return handleLinkStatus(request, env, "academy");
    case "GET /api/bifrost/launch/studio":
      return handleLinkStatus(request, env, "studio");
    case "POST /api/bifrost/family":
      return handleFamilyReview(request, env);
    case "GET /api/bifrost/link-status":
      return handleLinkStatus(request, env);
    case "GET /api/bifrost/identity":
    case "POST /api/bifrost/identity":
      return handleAdultIdentity(request, env);
    case "POST /api/bifrost/register":
    case "POST /api/bifrost/confirm":
      return registerAtGate(request, env, path);
    case "POST /api/auth/signup":
      return handleSignup(request, env);
    case "POST /api/auth/signin":
      return handleSignin(request, env);
    case "POST /api/auth/signout":
      return handleSignout(request, env);
    case "POST /api/auth/resend":
      return handleResendConfirmation(request, env);
    case "POST /api/auth/recover":
      return handlePasswordRecovery(request, env);
    case "POST /api/auth/adopt":
      return handleAdoptSession(request, env);
    case "POST /api/auth/password":
      return handlePasswordChange(request, env);
    case "GET /api/account":
      return handleAccount(request, env);
    case "POST /api/checkout":
      return handleCreateCheckout(request, env);
    case "GET /api/checkout/status":
      return handleCheckoutStatus(request, env);
    case "POST /api/billing/portal":
      return handleBillingPortal(request, env);
    default:
      return jsonResponse(
        { ok: false, error: "not_found", message: "API route not found." },
        404,
      );
  }
}

// Device category is a browser signal; the server binds the lease to the verified Auth session ID.
function authSessionId(session){
  try{const part=session.accessToken.split(".")[1];const raw=atob(part.replace(/-/g,"+").replace(/_/g,"/"));const id=JSON.parse(raw).session_id;if(isUuid(id))return id}catch{}
  throw new AppError(401,"invalid_device_session","Sign in again to establish a device session.");
}
function deviceCategory(request,hint){
  const ua=request.headers.get("User-Agent")||"";
  if(/iPad|Tablet|PlayBook|Silk/i.test(ua))return "tablet";
  if(/iPhone|iPod|Windows Phone|Android.*Mobile|Mobile.*Android/i.test(ua)||request.headers.get("Sec-CH-UA-Mobile")==="?1"||hint==="phone")return "phone";
  if(/Android/i.test(ua)&&!/Mobile/i.test(ua)||/Macintosh/i.test(ua)&&hint==="tablet")return "tablet";
  return "computer";
}
async function deviceOperation(request,env,session,action="status",hint=null,target=null){
  const result=await dbRpc(env,"botd_device_session",{p_owner:session.user.id,p_session:authSessionId(session),p_category:deviceCategory(request,hint),p_action:action,p_target:target});
  if(!result||typeof result.active!=="boolean"||typeof result.editing!=="boolean")throw new AppError(503,"device_service_unavailable","Device session service unavailable. Your work is retained.");
  return result
}
async function requireDeviceAccess(request,env,session,edit=false){
  const status=await deviceOperation(request,env,session);
  if(!status.active)throw new AppError(409,"device_session_blocked","This device session is no longer active. Transfer the session to continue.");
  if(edit&&!status.editing)throw new AppError(409,"editing_session_required","Editing is active on another device. Transfer editing control to save.");
  return status
}
async function handleDeviceSession(request,env){
  const session=await requireSession(request,env);
  if(session.recovery||!await userHasCoachProAccess(session.user.id,env,session.accessToken))throw new AppError(403,"coach_subscription_required","An active Premium account is required.");
  const body=await readJson(request);
  const action=body.action||"status";
  if(!["status","transfer","edit","revoke"].includes(action))throw new AppError(400,"invalid_device_action","Invalid device action.");
  if(!sameUserId(body.account,session.user.id))throw new AppError(409,"account_context_mismatch","Reload the application to use the current account.");
  const result=isLive(env)?{active:true,editing:true,category:deviceCategory(request,body.deviceClass),devices:[]}:await deviceOperation(request,env,session,action,body.deviceClass,body.target||null);
  return jsonResponseWithCookies({ok:true,...result},200,session.cookieHeaders)
}

async function handleHealth(env) {
  const livePrices = await checkStripePrices(env);
  const checks = {
    environment: Object.hasOwn(ENVIRONMENTS, env.ENVIRONMENT),
    appUrl: env.APP_URL?.replace(/\/$/, "") === deployment(env).appUrl,
    supabaseUrl: normalizeSupabaseUrl(env.SUPABASE_URL) === deployment(env).supabaseUrl,
    supabasePublishableKey: isPublishableSupabaseKey(
      env.SUPABASE_PUBLISHABLE_KEY,
    ),
    supabaseSecretKey: isBackendSupabaseKey(env.SUPABASE_SECRET_KEY),
    stripeModeSecretKey:
      typeof env.STRIPE_SECRET_KEY === "string" &&
      env.STRIPE_SECRET_KEY.startsWith(isLive(env) ? "sk_live_" : "sk_test_"),
    stripeMonthlyPrice: livePrices.monthly,
    stripeAnnualPrice: livePrices.annual,
    stripeWebhookSecret:
      typeof env.STRIPE_WEBHOOK_SECRET === "string" &&
      env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_"),
    paymentStateSchema: await checkPaymentStateSchema(env),
  };

  return jsonResponse({
    ok: Object.values(checks).every(Boolean),
    service: `botd-app-${env.ENVIRONMENT}`,
    version: isLive(env) ? `${RELEASE_VERSION}-production-v1` : `${STAGING_PREVIEW_VERSION}-staging`,
    release: RELEASE_VERSION,
    previewVersion: isLive(env) ? null : STAGING_PREVIEW_VERSION,
    environment: env.ENVIRONMENT,
    mode: isLive(env) ? "live-production" : "staging-test-only",
    checks,
    now: new Date().toISOString(),
  });
}

/**
 * Staging adult registration reuses the existing provider and terms contract.
 * Email confirmation is separate from login. Neither response installs a
 * session or grants guardian, pilot, paid, or companion access.
 */
async function registerAtGate(request, env, path) {
  if (!signupAtGateEnabled(env)) throw new AppError(404, "not_found", "Not found.");
  if (request.headers.get("Origin") !== getAppUrl(env)) throw new AppError(403, "origin_required", "Use Heimdall.");
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new AppError(415, "json_required", "Use Heimdall.");
  }
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if ([ACCESS_COOKIE, REFRESH_COOKIE, RECOVERY_COOKIE, SHARED_RECOVERY_COOKIE].some(key => cookies[key])) {
    throw new AppError(409, "account_context_exists", "Finish the current session first.");
  }
  if (path === "/api/bifrost/register") return handleSignup(request, env, true);
  const body = await readJson(request);
  if (typeof body.code !== "string" || !/^[0-9]{8}$/.test(body.code)) {
    throw new AppError(400, "invalid_code", "Enter your eight-digit confirmation code.");
  }
  const { data } = await supabaseAuthRequest(env, "/auth/v1/verify", {
    method: "POST", body: { type: "signup", email: normalizeEmail(body.email), token: body.code },
    friendlyAuthErrors: true,
  });
  if (!data?.user?.email_confirmed_at || !data.access_token) {
    throw new AppError(403, "confirmation_failed", "Confirmation could not be verified.");
  }
  // Retire this provider-created confirmation session before ordinary login.
  await supabaseAuthRequest(env, "/auth/v1/logout?scope=local", {
    method: "POST", accessToken: data.access_token, body: {},
  });
  return jsonResponse({ ok: true }, 200);
}

// Staging has one enrollment path. Old browser tabs and direct requests must
// never fall through to the legacy handler, even when the front door is off.
// Provider-level signup control is still required for direct Supabase clients.
function signupAtGateEnabled(env) {
  return bifrostFrontDoorEnabled(env) && env.FENRIR_SIGNUP_REVIEW === "1";
}

function requireLegacyRegistration(env) {
  if (!isLive(env)) {
    throw new AppError(403, "registration_closed", "Registration through Playbook Studio is closed. Existing accounts can still sign in.");
  }
}

async function handleSignup(request, env, gate = false) {
  if (!gate) requireLegacyRegistration(env);
  assertSupabaseAuthConfig(env);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = validatePassword(body.password);

  if (gate && ([...password].length < 15 || new TextEncoder().encode(password).length > 72)) {
    throw new AppError(400, "invalid_password", "Use at least 15 characters and at most 72 UTF-8 bytes.");
  }
  if (body.acceptTerms !== true) {
    throw new AppError(
      400,
      "terms_required",
      "You must accept the Terms of Service and Privacy Policy.",
    );
  }

  const redirect = `${getAppUrl(env)}/?auth=confirmed`;
  const result = await supabaseAuthRequest(
    env,
    `/auth/v1/signup?redirect_to=${encodeURIComponent(redirect)}`,
    {
      method: "POST",
      body: {
        email,
        password,
        data: {
          accepted_terms_at: new Date().toISOString(),
          accepted_terms_version: "2026-09-07",
        },
      },
      friendlyAuthErrors: true,
    },
  );

  if (gate) {
    if (result.data?.access_token) {
      // An auto-confirm provider is incompatible with this review flow.
      await supabaseAuthRequest(env, "/auth/v1/logout?scope=local", {
        method: "POST", accessToken: result.data.access_token, body: {},
      });
      throw new AppError(503, "confirmation_required", "Email confirmation is unavailable.");
    }
    return jsonResponse({ ok: true }, 200);
  }
  const cookies = result.data?.access_token
    ? [...sessionCookies(result.data), clearRecoveryCookie()]
    : [clearRecoveryCookie()];

  return jsonResponseWithCookies(
    {
      ok: true,
      signedIn: Boolean(result.data?.access_token),
      message: result.data?.access_token
        ? "Your account is ready."
        : "Check your email and confirm your address to finish creating your account.",
    },
    200,
    cookies,
  );
}

/**
 * Review-only bridge to the shared assurance RPC. Never use the backend key
 * here: PostgREST must verify the current caller's actual access token.
 * Disabled on existing deployments until full schema and recovery acceptance.
 */
function sharedAuthReview(env) {
  return !isLive(env) && env.FENRIR_SHARED_AUTH_REVIEW === "1";
}

/** Execute only our two self-scoped identity RPCs with the caller's token. */
async function identityRpc(env, token, name, body = {}) {
  if (!["fenrir_playbook_assurance", "fenrir_confirm_playbook_mfa", "fenrir_begin_mfa_factor_add", "fenrir_finish_mfa_factor_add"].includes(name)) {
    throw new AppError(503, "policy_unavailable", "Account security is unavailable.");
  }
  const result = await supabaseAuthRequest(env, "/rest/v1/rpc/" + name, {
    method: "POST", accessToken: token, body,
    allowAuthFailure: true,
  });
  if (!result.response.ok) {
    throw new AppError(503, "policy_unavailable", "Account security is unavailable. Try again later.");
  }
  return result.data;
}

/**
 * Check ordinary assurance on every protected route, including service-role
 * billing routes. Never infer MFA from cookies or the browser's current view.
 * Persist sticky protection for externally verified AAL2 sessions as well.
 */
async function reviewAssurance(session, env) {
  if (session.recovery) return { state: "denied" };
  const { interpretAssurance } = await import("./identity-mfa.js");
  let assurance = interpretAssurance(
    await identityRpc(env, session.accessToken, "fenrir_playbook_assurance")
  );
  if (assurance.state === "verified" && assurance.aal2 && !assurance.protected) {
    if (await identityRpc(env, session.accessToken, "fenrir_confirm_playbook_mfa") !== true) {
      throw new AppError(503, "policy_unavailable", "MFA protection could not be confirmed.");
    }
    assurance = interpretAssurance(
      await identityRpc(env, session.accessToken, "fenrir_playbook_assurance")
    );
    if (assurance.state !== "verified" || !assurance.aal2 || !assurance.protected) {
      throw new AppError(403, "mfa_required", "Complete account verification to continue.");
    }
  }
  return assurance;
}

/** Return only the pending account context; never reveal billing or editor data. */
function restrictedAccountResponse(session, assurance) {
  const pending = assurance.state === "mfa_pending";
  return jsonResponseWithCookies({
    ok: true, authenticated: false, mfaPending: pending, mfaEnabled: true,
    ...(pending ? { user: publicUser(session.user) } : {}),
  }, 200, pending ? session.cookieHeaders : clearSessionCookies());
}

/**
 * MFA status/enroll/verify is separate from ordinary protected endpoints.
 * Bind mutations to the currently verified account and session ID so a stale
 * tab cannot submit an enrollment or code for a newly switched account.
 * AAL1 cookies are only a primary credential; every protected endpoint
 * independently enforces assurance. No access or refresh token enters JSON.
 */
async function handleMfaRequest(request, env, path) {
  if (!sharedAuthReview(env)) {
    throw new AppError(404, "not_found", "Account security review is unavailable.");
  }
  if (request.method === "POST" && request.headers.get("Origin") !== getAppUrl(env)) {
    throw new AppError(403, "cross_origin_blocked", "Use the current application to verify your account.");
  }
  const session = await resolveSession(request, env);
  if (!session || session.recovery) {
    throw new AppError(401, "authentication_required", "Sign in again to continue.");
  }

  const { createMfaAdapter } = await import("./identity-mfa.js");
  const adapter = createMfaAdapter({
    rpc: (token, name, body) => identityRpc(env, token, name, body),
    auth: async (token, endpoint, options) => {
      const result = await supabaseAuthRequest(env, "/auth/v1" + endpoint, {
        ...options, accessToken: token, friendlyAuthErrors: true,
      });
      return result.data;
    },
    makeLabel: () => "Playbook authenticator " + crypto.randomUUID().slice(0, 8),
  });
  const binding = { accountId: session.user.id, sessionId: authSessionId(session) };
  if (path === "/api/auth/mfa/status") {
    const status = await adapter.status(session);
    return jsonResponseWithCookies({ ok: true, ...status, ...binding }, 200, session.cookieHeaders);
  }

  const body = await readJson(request);
  if (body.accountId !== binding.accountId || body.sessionId !== binding.sessionId) {
    throw new AppError(409, "account_context_mismatch", "Account session changed. Sign in again.");
  }
  if (path === "/api/auth/mfa/enroll") {
    const enrollment = await adapter.enroll(session);
    return jsonResponseWithCookies({ ok: true, ...enrollment, ...binding }, 200, session.cookieHeaders);
  }
  const verified = await adapter.verify(session, body.factorId, body.code);
  return jsonResponseWithCookies({ ok: true, message: "Two-step verification complete." }, 200,
    [...sessionCookies(verified), clearRecoveryCookie()]);
}

/**
 * Staging-only entry to existing Heimdall assurance and password sign-in.
 * The separate opt-in prevents a portal UI release from activating auth.
 * The status response deliberately omits identifiers, roles and app data.
 * A pending or existing credential must be resolved in the existing app;
 * the portal never silently switches accounts or interrupts recovery.
 */
async function handleBifrostFrontDoor(request, env) {
  if (isLive(env)) throw new AppError(404, "not_found", "Not found.");
  const enabled = bifrostFrontDoorEnabled(env);
  if (!enabled) {
    if (request.method === "POST") {
      throw new AppError(404, "not_found", "Command Center sign-in is not enabled.");
    }
    return jsonResponse({ ok: true, state: "disabled" }, 200);
  }

  // A same-site Academy origin is not the same as the portal origin.
  // Do not permit a password POST with an absent Origin, either.
  if (request.method === "POST" && request.headers.get("Origin") !== getAppUrl(env)) {
    throw new AppError(403, "cross_origin_blocked", "Use Command Center to sign in.");
  }
  assertSupabaseAuthConfig(env);
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  const recovering = Boolean(cookies[RECOVERY_COOKIE] || cookies[SHARED_RECOVERY_COOKIE]);
  const hasCredential = Boolean(cookies[ACCESS_COOKIE] || cookies[REFRESH_COOKIE]);
  if (request.method === "POST") {
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new AppError(415, "json_required", "Use Command Center to sign in.");
    }
    if (recovering || hasCredential) {
      throw new AppError(409, "account_context_exists", "Check or finish the existing session before signing in.");
    }
    // Reuse the established provider grant, assurance check and host-only
    // cookies. No session issuance or MFA implementation in this adapter.
    return handleSignin(request, env);
  }
  const { state, cookieHeaders } = await inspectBifrostSession(request, env);
  return jsonResponseWithCookies({ ok: true, state }, 200, cookieHeaders);
}

/** Both reviewed gates must be intentionally enabled; never active in production. */
function bifrostFrontDoorEnabled(env) {
  return sharedAuthReview(env) && env.FENRIR_BIFROST_FRONT_DOOR_REVIEW === "1";
}

/**
 * Observe the ordinary session using the existing provider and assurance RPC.
 * The caller must enforce the staging feature flags first. Preserve any rotated
 * cookies on every outcome, and do not confuse recovery with ordinary access.
 * No role, entitlement or canonical identity is inferred from this observation.
 */
async function inspectBifrostSession(request, env) {
  assertSupabaseAuthConfig(env);
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if (cookies[RECOVERY_COOKIE] || cookies[SHARED_RECOVERY_COOKIE]) {
    return { state: "recovery", cookieHeaders: [] };
  }
  if (!cookies[ACCESS_COOKIE] && !cookies[REFRESH_COOKIE]) {
    return { state: "signed-out", cookieHeaders: [] };
  }
  const session = await resolveSession(request, env);
  if (!session) {
    // Do not clear an existing credential on an ambiguous provider failure.
    return { state: "session-unavailable", cookieHeaders: [] };
  }
  const assurance = await reviewAssurance(session, env);
  const state = assurance.state === "verified" ? "verified"
    : assurance.state === "mfa_pending" ? "mfa-pending" : "denied";
  return { state, cookieHeaders: session.cookieHeaders };
}

/**
 * Render the public staging gate or the verified-session-only workshop.
 * Re-evaluate the provider session on every workshop request, including HEAD.
 * Fixed same-origin redirects carry any refreshed cookies; no user-supplied
 * return URL and no private data, purchases or cross-application token grants.
 */
async function handleHeimdallPage(request, env, path) {
  const entering = path === "/saikujo" || path === "/saikujo.html";
  if (!bifrostFrontDoorEnabled(env) || (path === "/heimdall/register" && !signupAtGateEnabled(env))) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  let cookies = [];
  if (entering) {
    const observation = await inspectBifrostSession(request, env);
    cookies = observation.cookieHeaders;
    if (observation.state !== "verified") return redirectResponse("/heimdall", cookies);
  }
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
  });
  appendCookies(headers, cookies);
  const html = entering ? SAIKUJO_HTML : path === "/heimdall/register" ? REGISTRATION_HTML : HEIMDALL_HTML;
  let page = entering && env.FENRIR_ADULT_IDENTITY_REVIEW === "1"
    ? html.replace('id="identity-panel" hidden', 'id="identity-panel"') : html;
  if (entering && env.FENRIR_ADULT_IDENTITY_REVIEW === "1" && env.FENRIR_PRIVATE_PROFILE_REVIEW === "1") {
    page = page.replace('id="private-profile"', 'id="private-profile" data-enabled="1"');
  }
  if (entering && env.FENRIR_FAMILY_REVIEW === "1") {
    page = page.replace('id="family-review" hidden', 'id="family-review"');
  }
  if (!signupAtGateEnabled(env)) {
    page = page.replace('<a href="/heimdall/register">Create an adult account</a>', "");
  }
  return new Response(request.method === "HEAD" ? null : page, { headers });
}

/**
 * The operator separately verifies the exact roster before issuing a permit.
 * This UI check detects changed sessions and roster edits. It grants no rights.
 * The signed enrollment RPC independently locks and validates the permit.
 */
async function handleFamilyReview(request, env) {
  if (!bifrostFrontDoorEnabled(env) || env.FENRIR_FAMILY_REVIEW !== "1") {
    throw new AppError(404, "not_found", "Not found.");
  }
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if (cookies[RECOVERY_COOKIE] || cookies[SHARED_RECOVERY_COOKIE]) {
    throw new AppError(403, "recovery_active", "Finish recovery first.");
  }
  if (request.headers.get("Origin") !== getAppUrl(env) || new URL(request.url).search ||
      request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new AppError(400, "invalid_request", "Use your workshop.");
  }
  const body = await readJson(request);
  const preview = body.action === "preview" && Object.keys(body).length === 1;
  if (!preview && !(body.action === "confirm" && Object.keys(body).length === 2 &&
      typeof body.review === "string" && /^[a-f0-9]{64}$/.test(body.review))) {
    throw new AppError(400, "invalid_review", "Review your family again.");
  }
  const session = await requireSession(request, env);
  const sid = authSessionId(session);
  const reply = (payload, status=200) => jsonResponseWithCookies(payload, status, session.cookieHeaders);
  const unavailable = () => reply({state:"unavailable"},403);
  const rpc = (name, params={}) => supabaseAuthRequest(env, "/rest/v1/rpc/" + name, {
    method:"POST", accessToken:session.accessToken, body:params, allowAuthFailure:true
  });
  const link = await rpc("yggdrasil_adult_identity", {p_challenge:null});
  if (!link.response.ok || link.data?.state !== "linked") return unavailable();
  const result = await rpc("academy_family_list_profiles");
  if (!result.response.ok || !Array.isArray(result.data)) return unavailable();
  const roster = result.data.filter(row => row?.profile_kind === "dependent");
  if (roster.length !== 3 || roster.some(row => !isUuid(row.id) ||
      typeof row.display_name !== "string" || !row.display_name.trim()) ||
      new Set(roster.map(row => row.id)).size !== 3) return unavailable();
  roster.sort((a,b) => a.id.localeCompare(b.id));
  const names = roster.map(row => row.display_name.trim());
  if (new Set(names.map(name => name.toLowerCase())).size !== 3) return unavailable();

  // Only names and a comparison digest reach the verified guardian. No
  // identifiers, tokens, credentials or browser-selected athlete arguments.
  const binding = JSON.stringify([session.user.id, sid, roster.map(row => row.id), names]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(binding));
  const review = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,"0")).join("");
  if (preview) return reply({state:"review", names, review});
  if (review !== body.review) return reply({state:"changed"},409);
  // Never retry an ambiguous write. Only the exact success sentinel is safe.
  try {
    const enrollment = await rpc("yggdrasil_enroll_pilot");
    if (enrollment.response.ok && enrollment.data === "pending-review") {
      return reply({state:"pending-review"});
    }
  } catch { /* A lost response may follow a committed transaction. */ }
  return reply({state:"check-required"},503);
}

/**
 * The closed workshop may show only the current adult's confirmed link.
 * A null challenge selects the registry's observation path. Never forward a
 * challenge or accept an actor from the browser, even during a future pilot.
 */
async function handleLinkStatus(request, env, launch = null) {
  if (!bifrostFrontDoorEnabled(env)) throw new AppError(404, "not_found", "Not found.");
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if (cookies[RECOVERY_COOKIE] || cookies[SHARED_RECOVERY_COOKIE]) {
    throw new AppError(403, "recovery_active", "Finish recovery first.");
  }
  const session = await requireSession(request, env);
  const reply = (state, status) => jsonResponseWithCookies({state}, status, session.cookieHeaders);
  try {
    const result = await supabaseAuthRequest(env, "/rest/v1/rpc/yggdrasil_adult_identity", {
      method:"POST", accessToken:session.accessToken, body:{p_challenge:null}, allowAuthFailure:true
    });
    if (result.response.ok && result.data?.state === "linked") {
      // Fixed destinations only. Never transfer credentials, person IDs or
      // roles across origins. Studio retains its device and license checks.
      if (launch === "studio") return redirectResponse("/", session.cookieHeaders);
      if (launch === "academy") {
        // Test the same caller against Academy's account boundary. The
        // destination still verifies its own account and selected athlete.
        const entry = await supabaseAuthRequest(env, "/rest/v1/rpc/academy_account_session_valid", {
          method:"POST", accessToken:session.accessToken, body:{}, allowAuthFailure:true
        });
        if (!entry.response.ok || entry.data !== true) return redirectResponse("/heimdall", session.cookieHeaders);
        return redirectResponse("https://academy.botdhockey.com/family.html?mode=choose", session.cookieHeaders);
      }
      return reply("linked", 200);
    }
  } catch { /* Keep the workshop usable when the registry cannot answer. */ }
  if (launch) return redirectResponse("/saikujo", session.cookieHeaders);
  return reply("unconfirmed", 503);
}

/**
 * A signed-in adult can check their own registry state or explicitly accept
 * a session-bound approval. No browser-supplied person or family identifiers.
 * Both the Worker and the registry enforce the current caller's assurance.
 */
async function handleAdultIdentity(request, env) {
  if (!bifrostFrontDoorEnabled(env) || env.FENRIR_ADULT_IDENTITY_REVIEW !== "1") {
    throw new AppError(404, "not_found", "Not found.");
  }
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if (cookies[RECOVERY_COOKIE] || cookies[SHARED_RECOVERY_COOKIE]) {
    throw new AppError(403, "recovery_active", "Finish recovery first.");
  }
  const write = request.method === "POST";
  let challenge = null;
  if (write) {
    if (request.headers.get("Origin") !== getAppUrl(env)) throw new AppError(403, "origin_required", "Use your workshop.");
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new AppError(415, "json_required", "Use your workshop.");
    }
    const body = await readJson(request);
    if (Object.keys(body).length !== 1 || typeof body.challenge !== "string" || !isUuid(body.challenge)) {
      throw new AppError(400, "invalid_confirmation", "Check your enrollment again.");
    }
    challenge = body.challenge;
  }
  const session = await requireSession(request, env);
  const result = await supabaseAuthRequest(env, "/rest/v1/rpc/yggdrasil_adult_identity", {
    method: "POST", accessToken: session.accessToken, body: { p_challenge: challenge }, allowAuthFailure: true,
  });
  const value = result.data;
  const reply = (data, status=200) => jsonResponseWithCookies(data, status, session.cookieHeaders);
  if (result.response.ok && value?.state === "linked") return reply({ ok: true, state: "linked" });
  if (!write && result.response.ok && value?.state === "eligible" && isUuid(value.challenge)) {
    return reply({ ok: true, state: "eligible", challenge: value.challenge });
  }
  return reply({ ok: false, state: "unavailable" }, result.response.status >= 500 ? 503 : 403);
}

// The database resolves the verified subject. Only editable fields and a
// session-bound version may cross this boundary in either direction.
async function handleMyProfile(request, env) {
  if (!bifrostFrontDoorEnabled(env) || env.FENRIR_ADULT_IDENTITY_REVIEW !== "1" ||
      env.FENRIR_PRIVATE_PROFILE_REVIEW !== "1") {
    throw new AppError(404, "not_found", "Not found.");
  }
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  if (cookies[RECOVERY_COOKIE] || cookies[SHARED_RECOVERY_COOKIE]) {
    throw new AppError(403, "recovery_active", "Finish recovery first.");
  }
  const write = request.method === "POST";
  const validVersion = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  const validFields = value => typeof value?.name === "string" && value.name.trim() === value.name &&
    value.name.length > 0 && [...value.name].length <= 48 &&
    !/[<>\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ud800-\udfff]/u.test(value.name) &&
    ["","forward","defense","goalie"].includes(value.position) && ["","left","right"].includes(value.shoots);
  let body = { p_version:null, p_name:null, p_position:null, p_shoots:null };
  if (write) {
    if (request.headers.get("Origin") !== getAppUrl(env)) throw new AppError(403, "origin_required", "Use your workshop.");
    if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new AppError(415, "json_required", "Use your workshop.");
    }
    const input = await readJson(request);
    if (Object.keys(input).sort().join(",") !== "name,position,shoots,version" ||
        !validVersion(input.version) || !validFields(input)) {
      throw new AppError(400, "invalid_profile", "Check your profile fields.");
    }
    body = { p_version:input.version, p_name:input.name, p_position:input.position, p_shoots:input.shoots };
  }
  const session = await requireSession(request, env);
  const { response, data } = await supabaseAuthRequest(env, "/rest/v1/rpc/yggdrasil_my_profile", {
    method:"POST", accessToken:session.accessToken, body, allowAuthFailure:true
  });
  const reply = (value, status) => jsonResponseWithCookies(value, status, session.cookieHeaders);
  if (write && response.ok && data?.state === "conflict") return reply({ok:false},409);
  const blank = !write && data?.name === null && data.position === null && data.shoots === null;
  if (!response.ok || !validVersion(data?.version) || !(blank || validFields(data))) {
    return reply({ok:false},response.status >= 500 ? 503 : 403);
  }
  return reply({ok:true, version:data.version, name:data.name, position:data.position, shoots:data.shoots},200);
}

async function handleSignin(request, env) {
  assertSupabaseAuthConfig(env);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const password = validatePassword(body.password, { enforceLength: false });

  const result = await supabaseAuthRequest(
    env,
    "/auth/v1/token?grant_type=password",
    {
      method: "POST",
      body: { email, password },
      friendlyAuthErrors: true,
    },
  );

  if (!result.data?.access_token || !result.data?.refresh_token) {
    throw new AppError(
      502,
      "invalid_auth_response",
      "The authentication service returned an incomplete session.",
      false,
    );
  }

  if (sharedAuthReview(env)) {
    const user = await getSupabaseUser(env, result.data.access_token);
    if (!user || user.id !== result.data.user?.id) {
      throw new AppError(401, "authentication_required", "Sign in again to continue.");
    }
    const assurance = await reviewAssurance({ user, accessToken: result.data.access_token, recovery: false }, env);
    if (assurance.state === "denied") {
      throw new AppError(403, "authentication_required", "This account cannot access Playbook Studio.");
    }
    return jsonResponseWithCookies({
      ok: true, mfaPending: assurance.state === "mfa_pending",
      message: assurance.state === "mfa_pending" ? "Complete two-step verification." : "Signed in.",
    }, 200, [...sessionCookies(result.data), clearRecoveryCookie()]);
  }

  return jsonResponseWithCookies(
    {
      ok: true,
      message: "Signed in.",
      user: publicUser(result.data.user),
    },
    200,
    [...sessionCookies(result.data), clearRecoveryCookie()],
  );
}

async function handleSignout(request, env) {
  assertSupabaseAuthConfig(env);
  const session = await resolveSession(request, env);

  if (session?.accessToken) {
    // Pending/recovery credentials may sign out but cannot acquire or mutate
    // application device leases. Logout remains available if policy is down.
    if (!isLive(env)) {
      try {
        if (!sharedAuthReview(env) || (await reviewAssurance(session, env)).state === "verified") {
          await deviceOperation(request, env, session, "release");
        }
      } catch (error) { console.warn("Device lease release skipped", error.code || "unknown"); }
    }
    try {
      await supabaseAuthRequest(env, "/auth/v1/logout?scope=local", {
        method: "POST",
        accessToken: session.accessToken,
        body: {},
      });
    } catch (error) {
      console.warn("Supabase signout call failed; local cookies were cleared", {
        message: error instanceof Error ? error.message : "unknown",
      });
    }
  }

  return jsonResponseWithCookies(
    { ok: true, message: "Signed out." },
    200,
    clearSessionCookies(),
  );
}

async function handleResendConfirmation(request, env) {
  requireLegacyRegistration(env);
  assertSupabaseAuthConfig(env);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const redirect = `${getAppUrl(env)}/?auth=confirmed`;

  await supabaseAuthRequest(
    env,
    `/auth/v1/resend?redirect_to=${encodeURIComponent(redirect)}`,
    {
      method: "POST",
      body: { type: "signup", email },
      friendlyAuthErrors: true,
    },
  );

  return jsonResponse({
    ok: true,
    message:
      "If that address has a pending account, a new confirmation message has been sent.",
  });
}

// This provider credential is intentionally NOT the normal account cookie.
// Its lifetime is bounded by the database transaction; no refresh is stored.
const SHARED_RECOVERY_COOKIE = "__Host-botd_recovery_access";

/**
 * Shared password recovery for both B.O.T.D. apps. Use existing provider
 * operations and database retirement state; never trust a browser token or
 * use recovery credentials for normal app access. Only the backend registers
 * a recovery transaction after provider verification.
 */
async function handleSharedRecovery(request, env, path) {
  if (!sharedAuthReview(env)) throw new AppError(404,"not_found","Recovery unavailable.");
  if (request.method === "POST" && request.headers.get("Origin") !== getAppUrl(env)) {
    throw new AppError(403,"cross_origin_blocked","Use the recovery page to continue.");
  }
  const { createRecoveryAdapter } = await import("./identity-recovery.js");
  const adapter = createRecoveryAdapter({
    auth: async (token, endpoint, options) => {
      const result = await supabaseAuthRequest(env,"/auth/v1"+endpoint,{
        method:options.method,body:options.body,accessToken:token,allowAuthFailure:true,
      });
      if (!result.response.ok) {
        if (options.neutral && result.response.status<500 && result.response.status!==429) return null;
        throw new AppError(result.response.status>=500?502:result.response.status,
          "recovery_request_failed",result.response.status===429
            ?"Too many attempts. Wait before trying again."
            :"Recovery verification or account update was not accepted.");
      }
      return result.data;
    },
    rpc: async (token,name) => {
      if (!["academy_recovery_available","academy_recovery_status","fenrir_begin_recovery_reset"].includes(name)) {
        throw new AppError(503,"policy_unavailable","Recovery unavailable.");
      }
      const result=await supabaseAuthRequest(env,"/rest/v1/rpc/"+name,{
        method:"POST",body:{},accessToken:token,allowAuthFailure:true,
      });
      if (!result.response.ok) throw new AppError(result.response.status>=500?503:403,
        "recovery_request_failed","Recovery security could not be confirmed. Request a new code.");
      return result.data;
    },
    register: (user,session) => dbRpc(env,"fenrir_register_recovery",{p_user:user,p_session:session}),
    sessionId: token => authSessionId({accessToken:token}),
  });
  const token=parseCookies(request.headers.get("Cookie")||"")[SHARED_RECOVERY_COOKIE];
  const clear=()=>serializeCookie(SHARED_RECOVERY_COOKIE,"",0);
  const pending=state=>jsonResponseWithCookies({ok:true,...state.status},200,
    [serializeCookie(SHARED_RECOVERY_COOKIE,state.token,600)]);
  if (path.endsWith("/cancel")) {
    // Never globally sign out an unrelated ordinary account when cancelling.
    return jsonResponseWithCookies({ok:true},200,[clear()]);
  }
  if (path.endsWith("/status")) {
    const available=await adapter.available();
    return jsonResponse({ok:true,available});
  }
  const body=await readJson(request);
  if (path.endsWith("/request")) {
    await adapter.requestCode(normalizeEmail(body.email));
    return jsonResponseWithCookies({ok:true},200,[clear()]);
  }
  if (path.endsWith("/verify")) return pending(await adapter.verifyEmail(normalizeEmail(body.email),body.code));
  if (path.endsWith("/mfa")) return pending(await adapter.verifyFactor(token,body,body.factorId,body.code));
  const result=await adapter.reset(token,body,body.password);
  // Do not touch ordinary cookies or local workspace data. The cutoff denies
  // older sessions for this recovered account on the next server check.
  return jsonResponseWithCookies({ok:true,...result},200,[clear()]);
}

async function handlePasswordRecovery(request, env) {
  assertSupabaseAuthConfig(env);
  if (sharedAuthReview(env)) {
    throw new AppError(403, "recovery_review_pending", "Password recovery is not enabled in this review.");
  }
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  // Supabase's default recovery email redirects with a session in the URL
  // fragment. Do not pre-mark the page as recovery mode: the shell enters
  // recovery mode only after that session has been validated and adopted.
  const redirect = `${getAppUrl(env)}/`;

  await supabaseAuthRequest(
    env,
    `/auth/v1/recover?redirect_to=${encodeURIComponent(redirect)}`,
    {
      method: "POST",
      body: { email },
      friendlyAuthErrors: true,
    },
  );

  return jsonResponse({
    ok: true,
    message:
      "If an account exists for that address, a password-reset message has been sent.",
  });
}

async function handleAdoptSession(request, env) {
  assertSupabaseAuthConfig(env);
  // Do not adopt a browser-supplied token pair in review mode. Email
  // confirmation still completes at the provider; ordinary access requires
  // a fresh password sign-in. Recovery integration is the next gated phase.
  if (sharedAuthReview(env)) {
    return jsonResponseWithCookies({
      ok: false, error: "fresh_signin_required",
      message: "Email link received. Sign in with your password. Recovery is not enabled in this review.",
    }, 403, clearSessionCookies());
  }
  const body = await readJson(request);
  const accessToken = requireToken(body.accessToken, "access token", 20);
  // Supabase refresh tokens are opaque and may be shorter than JWT access
  // tokens. RC2 incorrectly required at least 20 characters and rejected a
  // valid recovery session before it could be stored.
  const refreshToken = requireToken(body.refreshToken, "refresh token", 8);
  const flowType = String(body.flowType || "").toLowerCase();
  const user = await getSupabaseUser(env, accessToken);

  if (!user) {
    throw new AppError(
      401,
      "invalid_session",
      "The email link is invalid or has expired.",
    );
  }

  const expiresIn = clampInteger(body.expiresIn, 60, 86_400, 3_600);
  const cookies = sessionCookies({
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
  });
  cookies.push(
    flowType === "recovery"
      ? recoveryCookie(user.id)
      : clearRecoveryCookie(),
  );

  return jsonResponseWithCookies(
    {
      ok: true,
      user: publicUser(user),
      recovery: flowType === "recovery",
    },
    200,
    cookies,
  );
}

async function handlePasswordChange(request, env) {
  assertSupabaseAuthConfig(env);
  if (sharedAuthReview(env)) {
    throw new AppError(403, "recovery_review_pending", "Password recovery is not enabled in this review.");
  }
  const session = await requireSession(request, env);
  if (!session.recovery) {
    throw new AppError(
      403,
      "recovery_session_required",
      "Open a fresh password-reset link before setting a new password.",
    );
  }

  const body = await readJson(request);
  const password = validatePassword(body.password);

  await supabaseAuthRequest(env, "/auth/v1/user", {
    method: "PUT",
    accessToken: session.accessToken,
    body: { password },
    friendlyAuthErrors: true,
  });

  // Revoke refresh sessions where supported, then require a clean sign-in
  // with the new password. Local account-scoped playbook data is untouched.
  try {
    await supabaseAuthRequest(env, "/auth/v1/logout?scope=global", {
      method: "POST",
      accessToken: session.accessToken,
      body: {},
      allowAuthFailure: true,
    });
  } catch (error) {
    console.warn("Supabase global signout after password reset failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
  }

  return jsonResponseWithCookies(
    {
      ok: true,
      message: "Password updated. Sign in with your new password.",
    },
    200,
    clearSessionCookies(),
  );
}

async function handleSession(request, env) {
  assertSupabaseAuthConfig(env);
  const session = await resolveSession(request, env);

  if (!session) {
    return jsonResponseWithCookies(
      { ok: true, authenticated: false, mfaEnabled: sharedAuthReview(env) },
      200,
      clearSessionCookies(),
    );
  }

  if (sharedAuthReview(env)) {
    const assurance = await reviewAssurance(session, env);
    if (assurance.state !== "verified") return restrictedAccountResponse(session, assurance);
  }

  return jsonResponseWithCookies(
    {
      ok: true,
      authenticated: true,
      mfaEnabled: sharedAuthReview(env),
      user: publicUser(session.user),
      recovery: session.recovery === true,
    },
    200,
    session.cookieHeaders,
  );
}

async function handleAccount(request, env) {
  assertSupabaseAuthConfig(env);
  const session = await resolveSession(request, env);

  if (!session) {
    return jsonResponseWithCookies(
      { ok: true, authenticated: false, mfaEnabled: sharedAuthReview(env) },
      200,
      clearSessionCookies(),
    );
  }

  if (sharedAuthReview(env)) {
    const assurance = await reviewAssurance(session, env);
    if (assurance.state !== "verified") return restrictedAccountResponse(session, assurance);
  }
  const data = await buildAccountPayload(session, env);
  return jsonResponseWithCookies(data, 200, session.cookieHeaders);
}

async function handleCreateCheckout(request, env) {
  assertBackendConfig(env);
  const session = await requireSession(request, env);
  const body = await readJson(request);
  const plan = body.plan === "monthly" || body.plan === "annual"
    ? body.plan
    : null;

  if (!plan) {
    throw new AppError(
      400,
      "invalid_plan",
      "Choose either the monthly or annual plan.",
    );
  }

  if (await userHasCoachProAccess(session.user.id, env)) {
    throw new AppError(
      409,
      "already_subscribed",
      "This account already has Coach Pro access. Use Manage billing for subscription changes.",
    );
  }

  const customerId = await getOrCreateStripeCustomer(session.user, env);
  const priceId = plan === "monthly"
    ? env.STRIPE_PRICE_MONTHLY
    : env.STRIPE_PRICE_ANNUAL;
  await requireExpectedPrice(env, priceId, plan);

  const form = new URLSearchParams();
  form.set("mode", "subscription");
  form.set("customer", customerId);
  form.set("client_reference_id", session.user.id);
  form.set("line_items[0][price]", priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("success_url", `${getAppUrl(env)}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${getAppUrl(env)}/?checkout=cancelled`);
  form.set("automatic_tax[enabled]", "true");
  form.set("allow_promotion_codes", "true");
  form.set("billing_address_collection", "auto");
  form.set("customer_update[address]", "auto");
  form.set("customer_update[name]", "auto");
  form.set("subscription_data[metadata][supabase_user_id]", session.user.id);
  form.set("subscription_data[metadata][plan]", plan);
  form.set("subscription_data[metadata][environment]", env.ENVIRONMENT);
  form.set("metadata[supabase_user_id]", session.user.id);
  form.set("metadata[plan]", plan);
  form.set("metadata[environment]", env.ENVIRONMENT);

  const checkout = await stripeRequest(env, "/v1/checkout/sessions", {
    method: "POST",
    form,
    idempotencyKey: `botd-checkout-${session.user.id}-${crypto.randomUUID()}`,
  });

  if (checkout.livemode !== isLive(env) || !String(checkout.id || "").startsWith(isLive(env) ? "cs_live_" : "cs_test_")) {
    throw new AppError(
      500,
      "stripe_mode_mismatch",
      "Stripe object mode does not match the selected environment.",
      false,
    );
  }

  if (!checkout.url) {
    throw new AppError(
      502,
      "stripe_checkout_unavailable",
      "Stripe did not return a checkout URL.",
      false,
    );
  }

  return jsonResponseWithCookies(
    { ok: true, url: checkout.url },
    200,
    session.cookieHeaders,
  );
}

async function handleCheckoutStatus(request, env) {
  assertBackendConfig(env);
  const session = await requireSession(request, env);
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") || "";

  if (!new RegExp(`^cs_${isLive(env) ? "live" : "test"}_[A-Za-z0-9_]+$`).test(sessionId)) {
    throw new AppError(
      400,
      "invalid_checkout_session",
      "The checkout session identifier is invalid.",
    );
  }

  const checkout = await stripeRequest(
    env,
    `/v1/checkout/sessions/${encodeURIComponent(sessionId)}?expand%5B%5D=subscription`,
    { method: "GET" },
  );

  const linkedUser =
    checkout.client_reference_id || checkout.metadata?.supabase_user_id;
  if (linkedUser !== session.user.id) {
    throw new AppError(
      403,
      "checkout_account_mismatch",
      "This checkout session belongs to a different account.",
    );
  }

  if (checkout.livemode !== isLive(env)) {
    throw new AppError(
      500,
      "stripe_mode_mismatch",
      "Stripe object mode does not match the selected environment.",
      false,
    );
  }

  if (checkout.status === "complete" && checkout.subscription) {
    const subscription = typeof checkout.subscription === "string"
      ? await retrieveStripeSubscription(checkout.subscription, env)
      : checkout.subscription;
    await syncStripeSubscription(subscription, env, session.user.id, {
      id: checkout.id,
      created: checkout.created || Math.floor(Date.now() / 1000),
      type: "checkout.session.completed",
    });
  }

  const account = await buildAccountPayload(session, env);
  return jsonResponseWithCookies(
    {
      ...account,
      checkout: {
        id: checkout.id,
        status: checkout.status,
        paymentStatus: checkout.payment_status,
      },
    },
    200,
    session.cookieHeaders,
  );
}

async function handleBillingPortal(request, env) {
  assertBackendConfig(env);
  const session = await requireSession(request, env);
  const customer = await findBillingCustomerByUser(session.user.id, env);

  if (!customer?.stripe_customer_id) {
    throw new AppError(
      404,
      "billing_customer_not_found",
      "No Stripe billing account is linked to this user yet.",
    );
  }

  const form = new URLSearchParams();
  form.set("customer", customer.stripe_customer_id);
  form.set("return_url", getAppUrl(env));

  const portal = await stripeRequest(
    env,
    "/v1/billing_portal/sessions",
    { method: "POST", form },
  );

  if (!portal.url) {
    throw new AppError(
      502,
      "billing_portal_unavailable",
      "Stripe did not return a billing portal URL.",
      false,
    );
  }

  return jsonResponseWithCookies(
    { ok: true, url: portal.url },
    200,
    session.cookieHeaders,
  );
}

async function handleAuthConfirmation(request, env) {
  assertSupabaseAuthConfig(env);
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash") || "";
  const type = url.searchParams.get("type") || "email";
  const allowedTypes = new Set([
    "email",
    "signup",
    "recovery",
    "invite",
    "magiclink",
    "email_change",
  ]);

  if (!tokenHash || tokenHash.length > 1_024 || !allowedTypes.has(type)) {
    return redirectResponse(`${getAppUrl(env)}/?auth_error=invalid_link`);
  }

  // Suppress explicit enrollment callbacks during a hold without consuming
  // their tokens. Recovery and ordinary sign-in use separate provider types.
  if (!isLive(env) && !signupAtGateEnabled(env) && (type === "signup" || type === "invite")) {
    return redirectResponse(getAppUrl(env) + "/?auth_error=invalid_link");
  }

  // In shared review mode do not consume the legacy recovery link or adopt
  // a URL token. The existing eight-digit email code is the supported path.
  if (sharedAuthReview(env) && type === "recovery") {
    return redirectResponse(getAppUrl(env)+"/account-recovery");
  }
  try {
    const result = await supabaseAuthRequest(env, "/auth/v1/verify", {
      method: "POST",
      body: { token_hash: tokenHash, type },
      friendlyAuthErrors: true,
    });

    if (!result.data?.access_token || !result.data?.refresh_token) {
      throw new AppError(401, "invalid_confirmation", "The email link is invalid or expired.");
    }

    const user = result.data.user
      || await getSupabaseUser(env, result.data.access_token);
    if (!user) {
      throw new AppError(401, "invalid_confirmation", "The email link is invalid or expired.");
    }

    if (sharedAuthReview(env)) {
      // Do not establish an ordinary session from an email-only verification.
      // Recovery must use its dedicated reviewed workflow before activation.
      const destination = type === "recovery"
        ? getAppUrl(env) + "/?auth_error=recovery_review_pending"
        : getAppUrl(env) + "/?auth=confirmed";
      return redirectResponse(destination, clearSessionCookies());
    }
    const cookies = sessionCookies(result.data);
    cookies.push(
      type === "recovery"
        ? recoveryCookie(user.id)
        : clearRecoveryCookie(),
    );
    const destination = type === "recovery"
      ? `${getAppUrl(env)}/?mode=recovery`
      : `${getAppUrl(env)}/?auth=confirmed`;
    return redirectResponse(destination, cookies);
  } catch (error) {
    console.warn("Email confirmation failed", {
      message: error instanceof Error ? error.message : "unknown",
    });
    return redirectResponse(`${getAppUrl(env)}/?auth_error=expired_link`);
  }
}

async function serveProtectedApplication(request, env) {
  assertSupabaseAuthConfig(env);
  const session = await resolveSession(request, env);

  if (!session) {
    return redirectResponse(`${getAppUrl(env)}/?next=app`, clearSessionCookies());
  }

  if (sharedAuthReview(env)) {
    const assurance = await reviewAssurance(session, env);
    if (assurance.state !== "verified") {
      return redirectResponse(getAppUrl(env) + "/?next=app",
        assurance.state === "mfa_pending" ? session.cookieHeaders : clearSessionCookies());
    }
  }

  const requestedAccountId = new URL(request.url).searchParams.get("account");
  if (
    requestedAccountId &&
    requestedAccountId.toLowerCase() !== String(session.user.id).toLowerCase()
  ) {
    throw new AppError(
      409,
      "account_context_mismatch",
      "Reload the application to use the current signed-in account.",
    );
  }

  const allowed = await userHasCoachProAccess(session.user.id, env, session.accessToken);
  if (!allowed) {
    return redirectResponse(`${getAppUrl(env)}/?access=required`, session.cookieHeaders);
  }

  const device=isLive(env)?{editing:true}:await requireDeviceAccess(request,env,session);
  const mode=device.editing&&device.category!=="phone"?"edit":"view";
  const category=["computer","tablet","phone"].includes(device.category)?device.category:"computer";
  const body = request.method === "HEAD"
    ? null
    : environmentLabel(renderAccountScopedApplication(APP_HTML, session.user.id).replace('const BOTD_DEVICE_MODE="unverified";','const BOTD_DEVICE_MODE="'+mode+'";').replace('const BOTD_DEVICE_CATEGORY="computer";','const BOTD_DEVICE_CATEGORY="'+category+'";'), env);
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    Pragma: "no-cache",
    "X-BOTD-Storage-Isolation": "account-scoped-v1",
  });
  appendCookies(headers, session.cookieHeaders);
  return new Response(body, { status: 200, headers });
}

function renderAccountScopedApplication(template, userId) {
  if (!isUuid(userId)) {
    throw new AppError(
      500,
      "invalid_account_context",
      "The application could not establish an account storage context.",
      false,
    );
  }

  const first = template.indexOf(APP_ACCOUNT_ID_TOKEN);
  const last = template.lastIndexOf(APP_ACCOUNT_ID_TOKEN);
  if (first < 0 || first !== last) {
    throw new AppError(
      500,
      "invalid_application_template",
      "The protected application template is not configured for account storage isolation.",
      false,
    );
  }

  return template.replace(APP_ACCOUNT_ID_TOKEN, userId.toLowerCase());
}

// Offer the shared gate only on clean staging visits. Keep the existing
// account controls and all callback routes intact, including fragment-based
// recovery (URL fragments never reach the Worker). Never forward a return URL.
function addWorkshopEntry(html, env) {
  const start = html.indexOf('<div class="pitch">');
  const end = html.indexOf('<div class="auth-side">', start);
  if (start < 0 || end <= start) return html;
  const welcome = `<div class="pitch" id="workshop-entry">
    <div class="eyebrow">BIFRÖST · B.O.T.D. HOCKEY</div>
    <h1>Your Saikujō</h1>
    <p>Sign in through Heimdall to set up your private hockey profile.</p>
    <nav aria-label="Workshop account" style="display:flex;gap:12px;flex-wrap:wrap">
      <a class="btn primary" href="/heimdall">Sign in</a>
      ${signupAtGateEnabled(env) ? '<a class="btn" href="/heimdall/register">Create an adult account</a>' : ""}
    </nav>
    <p>Already have a B.O.T.D. account? Use your existing sign-in.</p>
  </div>`;
  return html.slice(0,start) + welcome + html.slice(end)
    .replace('<h2>B.O.T.D. account</h2>', '<h2>Playbook Studio</h2>')
    .replace('<div class="plans-head">', '<p><a class="btn" href="/heimdall">Open my Saikujō</a></p><div class="plans-head">');
}

async function servePublicAsset(request, env, path) {
  if (path === "/app-v6.8.html" || path.startsWith("/private/")) {
    return new Response("Not found", { status: 404 });
  }

  const assetPath = path === "/" ? "/index.html" : path;
  return serveAssetAt(request, env, assetPath, {
    cache: assetPath === "/botd-logo.webp" ? "immutable" : "public",
  });
}

async function serveAssetAt(request, env, assetPath, options = {}) {
  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    throw new AppError(
      500,
      "assets_binding_missing",
      "The Worker static-assets binding is not configured.",
      false,
    );
  }

  const sourceUrl = new URL(request.url);
  sourceUrl.pathname = assetPath;
  sourceUrl.search = "";
  const assetRequest = new Request(sourceUrl.toString(), {
    method: request.method === "HEAD" ? "HEAD" : "GET",
    headers: request.headers,
  });
  const asset = await env.ASSETS.fetch(assetRequest);
  const headers = new Headers(asset.headers);

  if (options.cache === "immutable") {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  } else if (options.cache === "no-store" || assetPath === "/index.html") {
    headers.set("Cache-Control", "private, no-store, max-age=0");
    headers.set("Pragma", "no-cache");
  } else {
    headers.set("Cache-Control", "public, max-age=300");
  }

  let body = asset.body;
  // The public portal stays credential-free. Advertise only a gate that
  // this Worker can serve. Heimdall still enforces access on every visit.
  if (assetPath === "/command-center.html" && bifrostFrontDoorEnabled(env) &&
      request.method === "GET" && asset.status === 200) {
    body = (await asset.text()).replace("<!-- heimdall-entry -->",
      '<a class="front-door-continue" href="/heimdall">Open my Saikujō through Heimdall</a>');
    headers.delete("Content-Length");
    headers.delete("ETag");
    headers.delete("Content-Encoding");
  }
  if (assetPath === "/index.html" && request.method !== "HEAD" && asset.status === 200 && !isLive(env)) {
    const html = await asset.text();
    const showEntry = bifrostFrontDoorEnabled(env) && !new URL(request.url).search;
    const studio = html.replace("Sign in or create your account", "Sign in");
    body = environmentLabel(showEntry ? addWorkshopEntry(studio, env) : studio, env);
    headers.delete("Content-Length"); headers.delete("ETag"); headers.delete("Content-Encoding");
  }
  return new Response(body, {
    status: asset.status,
    statusText: asset.statusText,
    headers,
  });
}

async function resolveSession(request, env) {
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  const accessToken = cookies[ACCESS_COOKIE];
  const refreshToken = cookies[REFRESH_COOKIE];
  const recoveryUserId = cookies[RECOVERY_COOKIE] || "";

  if (accessToken) {
    const user = await getSupabaseUser(env, accessToken);
    if (user) {
      return {
        user,
        accessToken,
        refreshToken: refreshToken || null,
        recovery: sameUserId(recoveryUserId, user.id),
        cookieHeaders: [],
      };
    }
  }

  if (!refreshToken) return null;

  try {
    const refreshed = await supabaseAuthRequest(
      env,
      "/auth/v1/token?grant_type=refresh_token",
      {
        method: "POST",
        body: { refresh_token: refreshToken },
        friendlyAuthErrors: false,
      },
    );

    const data = refreshed.data;
    if (!data?.access_token || !data?.refresh_token || !data?.user) return null;

    return {
      user: data.user,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      recovery: sameUserId(recoveryUserId, data.user.id),
      cookieHeaders: sessionCookies(data),
    };
  } catch {
    return null;
  }
}

/** Every protected API must use this gate, including backend billing calls. */
async function requireSession(request, env) {
  const session = await resolveSession(request, env);
  if (!session) {
    throw new AppError(401, "authentication_required", "Sign in to continue.");
  }
  if (sharedAuthReview(env)) {
    const assurance = await reviewAssurance(session, env);
    if (assurance.state !== "verified") {
      throw new AppError(403, assurance.state === "mfa_pending" ? "mfa_required" : "authentication_required",
        "Complete account verification to continue.");
    }
  }
  return session;
}

async function getSupabaseUser(env, accessToken) {
  try {
    const result = await supabaseAuthRequest(env, "/auth/v1/user", {
      method: "GET",
      accessToken,
      allowAuthFailure: true,
    });
    return result.response.ok ? result.data : null;
  } catch {
    return null;
  }
}

async function supabaseAuthRequest(env, path, options = {}) {
  assertSupabaseAuthConfig(env);
  const base = normalizeSupabaseUrl(env.SUPABASE_URL);
  const key = env.SUPABASE_PUBLISHABLE_KEY;
  const headers = new Headers({
    apikey: key,
    Accept: JSON_TYPE,
  });
  if (options.accessToken) {
    headers.set("Authorization", `Bearer ${options.accessToken}`);
  } else if (key.startsWith("eyJ")) {
    // Legacy anon keys are JWTs and are also accepted as bearer tokens.
    headers.set("Authorization", `Bearer ${key}`);
  }

  let body;
  if (options.body !== undefined) {
    headers.set("Content-Type", JSON_TYPE);
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${base}${path}`, {
    method: options.method || "GET",
    headers,
    body,
  });
  const data = await readResponseData(response);

  if (!response.ok && !options.allowAuthFailure) {
    const friendly = options.friendlyAuthErrors
      ? friendlyAuthError(response.status, data)
      : null;
    if (friendly) throw friendly;
    throw new AppError(
      response.status >= 500 ? 502 : response.status,
      "authentication_service_error",
      "The authentication service could not complete the request.",
      response.status < 500,
    );
  }

  return { response, data };
}

function friendlyAuthError(status, data) {
  const raw = String(data?.msg || data?.message || data?.error_description || "").toLowerCase();
  const code = String(data?.code || data?.error_code || "").toLowerCase();

  if (raw.includes("invalid login") || raw.includes("invalid credentials")) {
    return new AppError(401, "invalid_credentials", "Email or password is incorrect.");
  }
  if (raw.includes("email not confirmed") || code.includes("email_not_confirmed")) {
    return new AppError(403, "email_not_confirmed", "Confirm your email address before signing in.");
  }
  if (raw.includes("already registered") || code.includes("user_already_exists")) {
    return new AppError(
      400,
      "signup_pending",
      "Check your email for account confirmation instructions.",
    );
  }
  if (raw.includes("rate limit") || status === 429) {
    return new AppError(429, "rate_limited", "Please wait a moment before trying again.");
  }
  if (raw.includes("password")) {
    return new AppError(400, "invalid_password", "The password does not meet the account requirements.");
  }
  if (status === 400 || status === 422) {
    return new AppError(400, "invalid_auth_request", "The authentication request could not be completed.");
  }
  return null;
}

async function buildAccountPayload(session, env) {
  const [entitlements, subscriptions, billingCustomers] = await Promise.all([
    dbSelect(
      env,
      "entitlements",
      {
        select: "entitlement,active,expires_at,source_subscription_id,updated_at",
        entitlement: `eq.${COACH_PRO}`,
        limit: "1",
      },
      session.accessToken,
    ),
    dbSelect(
      env,
      "subscriptions",
      {
        select:
          "stripe_subscription_id,stripe_price_id,billing_interval,status,current_period_end,cancel_at_period_end,grace_period_end,livemode,updated_at",
        order: "updated_at.desc",
      },
      session.accessToken,
    ),
    dbSelect(
      env,
      "billing_customers",
      { select: "stripe_customer_id", limit: "1" },
      session.accessToken,
    ),
  ]);

  const entitlement = entitlements[0] || null;
  const effectiveActive = isEntitlementCurrentlyActive(entitlement);
  const normalizedSubscriptions = subscriptions.map((subscription) => ({
    ...subscription,
    plan: planForPrice(subscription.stripe_price_id, env),
  }));

  return {
    ok: true,
    authenticated: true,
    mfaEnabled: sharedAuthReview(env),
    user: publicUser(session.user),
    recovery: session.recovery === true,
    entitlement: entitlement
      ? { ...entitlement, active: effectiveActive }
      : {
          entitlement: COACH_PRO,
          active: false,
          expires_at: null,
          source_subscription_id: null,
        },
    subscriptions: normalizedSubscriptions,
    hasBillingCustomer: billingCustomers.length > 0,
    production: isLive(env),
    staging: !isLive(env),
  };
}

async function userHasCoachProAccess(userId, env, accessToken = null) {
  const rows = await dbSelect(
    env,
    "entitlements",
    {
      select: "active,expires_at",
      user_id: `eq.${userId}`,
      entitlement: `eq.${COACH_PRO}`,
      limit: "1",
    },
    accessToken,
  );
  return isEntitlementCurrentlyActive(rows[0] || null);
}

function isEntitlementCurrentlyActive(entitlement) {
  if (!entitlement?.active) return false;
  if (!entitlement.expires_at) return true;
  const expires = Date.parse(entitlement.expires_at);
  return Number.isFinite(expires) && expires > Date.now();
}

async function getOrCreateStripeCustomer(user, env) {
  const existing = await findBillingCustomerByUser(user.id, env);
  if (existing?.stripe_customer_id) {
    const customer = await retrieveStripeCustomerIfActive(
      existing.stripe_customer_id,
      env,
    );
    if (customer) return customer.id;
  }

  return createStripeCustomer(user, env);
}

async function retrieveStripeCustomerIfActive(customerId, env) {
  if (!/^cus_[A-Za-z0-9_]+$/.test(String(customerId || ""))) return null;

  assertStripeConfig(env);
  const response = await fetch(
    `https://api.stripe.com/v1/customers/${encodeURIComponent(customerId)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        Accept: JSON_TYPE,
      },
    },
  );
  const data = await readResponseData(response);

  if (response.status === 404 || data?.deleted === true) return null;

  if (!response.ok) {
    console.error("Stripe customer lookup failed", {
      customerId,
      status: response.status,
      type: data?.error?.type,
      code: data?.error?.code,
    });
    throw new AppError(
      response.status >= 500 ? 502 : 400,
      "stripe_request_failed",
      "Stripe could not complete the billing request.",
      true,
    );
  }

  if (data.livemode !== isLive(env)) {
    throw new AppError(
      500,
      "stripe_mode_mismatch",
      "Stripe object mode does not match the selected environment.",
      false,
    );
  }

  return data;
}

async function createStripeCustomer(user, env) {
  const form = new URLSearchParams();
  form.set("email", user.email);
  form.set("metadata[supabase_user_id]", user.id);
  form.set("metadata[environment]", env.ENVIRONMENT);

  const customer = await stripeRequest(env, "/v1/customers", {
    method: "POST",
    form,
    idempotencyKey: `botd-customer-${user.id}`,
  });

  if (customer.livemode !== isLive(env)) {
    throw new AppError(
      500,
      "stripe_mode_mismatch",
      "Stripe object mode does not match the selected environment.",
      false,
    );
  }

  await upsertBillingCustomer(user.id, customer.id, env);
  return customer.id;
}

async function findBillingCustomerByUser(userId, env) {
  const rows = await dbSelect(env, "billing_customers", {
    select: "user_id,stripe_customer_id",
    user_id: `eq.${userId}`,
    limit: "1",
  });
  return rows[0] || null;
}

async function findBillingCustomerByStripeId(customerId, env) {
  const rows = await dbSelect(env, "billing_customers", {
    select: "user_id,stripe_customer_id",
    stripe_customer_id: `eq.${customerId}`,
    limit: "1",
  });
  return rows[0] || null;
}

async function upsertBillingCustomer(userId, customerId, env) {
  await dbWrite(
    env,
    "billing_customers",
    [{ user_id: userId, stripe_customer_id: customerId }],
    { onConflict: "user_id", prefer: "resolution=merge-duplicates,return=minimal" },
  );
}

async function dbSelect(env, table, query = {}, accessToken = null) {
  assertSupabaseDataConfig(env, Boolean(accessToken));
  const params = new URLSearchParams(query);
  const key = accessToken
    ? env.SUPABASE_PUBLISHABLE_KEY
    : env.SUPABASE_SECRET_KEY;
  const headers = new Headers({
    apikey: key,
    Accept: JSON_TYPE,
    "Accept-Profile": "public",
  });
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  } else if (key.startsWith("eyJ")) {
    // New sb_secret_ keys authorize through the apikey header. Legacy
    // service_role JWTs additionally use the bearer header.
    headers.set("Authorization", `Bearer ${key}`);
  }
  const response = await fetch(
    `${normalizeSupabaseUrl(env.SUPABASE_URL)}/rest/v1/${encodeURIComponent(table)}?${params.toString()}`,
    { method: "GET", headers },
  );
  const data = await readResponseData(response);

  if (!response.ok) {
    console.error("Supabase select failed", { table, status: response.status, data });
    throw new AppError(
      502,
      "database_read_failed",
      "Account data could not be loaded.",
      false,
    );
  }
  return Array.isArray(data) ? data : [];
}

async function dbWrite(env, table, rows, options = {}) {
  assertSupabaseDataConfig(env, false);
  const params = new URLSearchParams();
  if (options.onConflict) params.set("on_conflict", options.onConflict);
  const query = params.toString() ? `?${params.toString()}` : "";
  const key = env.SUPABASE_SECRET_KEY;
  const headers = new Headers({
    apikey: key,
    "Content-Type": JSON_TYPE,
    Accept: JSON_TYPE,
    "Content-Profile": "public",
    Prefer: options.prefer || "return=minimal",
  });
  if (key.startsWith("eyJ")) {
    headers.set("Authorization", `Bearer ${key}`);
  }
  const response = await fetch(
    `${normalizeSupabaseUrl(env.SUPABASE_URL)}/rest/v1/${encodeURIComponent(table)}${query}`,
    {
      method: options.method || "POST",
      headers,
      body: JSON.stringify(rows),
    },
  );
  const data = await readResponseData(response);

  if (!response.ok) {
    console.error("Supabase write failed", { table, status: response.status, data });
    throw new AppError(
      502,
      "database_write_failed",
      "Account data could not be updated.",
      false,
    );
  }
  return data;
}

async function dbRpc(env, functionName, argumentsObject = {}) {
  assertSupabaseDataConfig(env, false);
  const key = env.SUPABASE_SECRET_KEY;
  const headers = new Headers({
    apikey: key,
    "Content-Type": JSON_TYPE,
    Accept: JSON_TYPE,
    "Content-Profile": "public",
    "Accept-Profile": "public",
    Prefer: "return=representation",
  });
  if (key.startsWith("eyJ")) headers.set("Authorization", `Bearer ${key}`);

  const response = await fetch(
    `${normalizeSupabaseUrl(env.SUPABASE_URL)}/rest/v1/rpc/${encodeURIComponent(functionName)}`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(argumentsObject),
    },
  );
  const data = await readResponseData(response);
  if (!response.ok) {
    console.error("Supabase RPC failed", {
      functionName,
      status: response.status,
      data,
    });
    throw new AppError(
      502,
      "database_write_failed",
      "Account data could not be updated.",
      false,
    );
  }
  return data;
}

async function checkPaymentStateSchema(env) {
  if (
    !normalizeSupabaseUrl(env.SUPABASE_URL) ||
    !isBackendSupabaseKey(env.SUPABASE_SECRET_KEY)
  ) {
    return false;
  }

  const key = env.SUPABASE_SECRET_KEY;
  const headers = new Headers({
    apikey: key,
    Accept: JSON_TYPE,
    "Accept-Profile": "public",
  });
  if (key.startsWith("eyJ")) headers.set("Authorization", `Bearer ${key}`);

  try {
    const response = await fetch(
      `${normalizeSupabaseUrl(env.SUPABASE_URL)}/rest/v1/subscriptions` +
        `?select=last_invoice_id,last_invoice_state,last_invoice_created,last_stripe_observed_at&limit=0`,
      { method: "GET", headers },
    );
    return response.ok;
  } catch {
    return false;
  }
}

async function checkStripePrices(env) {
  const result = { monthly: false, annual: false };
  try {
    assertStripeConfig(env);
    const [monthly, annual] = await Promise.all([
      fetchStripePrice(env, env.STRIPE_PRICE_MONTHLY),
      fetchStripePrice(env, env.STRIPE_PRICE_ANNUAL),
    ]);
    result.monthly = isExpectedPrice(monthly, "monthly", env);
    result.annual = isExpectedPrice(annual, "annual", env);
  } catch {
    // Health checks report false rather than exposing provider details.
  }
  return result;
}

async function fetchStripePrice(env, priceId) {
  const response = await fetch(
    `https://api.stripe.com/v1/prices/${encodeURIComponent(priceId)}?expand%5B%5D=product`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        Accept: JSON_TYPE,
      },
    },
  );
  if (!response.ok) return null;
  return readResponseData(response);
}

function isExpectedPrice(price, plan, env) {
  const expected = plan === "monthly"
    ? { amount: 999, interval: "month" }
    : { amount: 7900, interval: "year" };
  return Boolean(
    price &&
    price.livemode === isLive(env) &&
    price.active === true &&
    price.type === "recurring" &&
    price.currency === "usd" &&
    price.unit_amount === expected.amount &&
    price.recurring?.interval === expected.interval &&
    Number(price.recurring?.interval_count || 1) === 1 &&
    (!price.product || typeof price.product === "string" || price.product.active !== false)
  );
}

async function requireExpectedPrice(env, priceId, plan) {
  const price = await fetchStripePrice(env, priceId);
  if (!isExpectedPrice(price, plan, env)) {
    throw new AppError(
      503,
      "stripe_price_mismatch",
      plan === "monthly"
        ? "The configured monthly price must be active USD 9.99 per month."
        : "The configured annual price must be active USD 79.00 per year.",
      false,
    );
  }
}

async function stripeRequest(env, path, options = {}) {
  assertStripeConfig(env);
  const headers = new Headers({
    Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
    Accept: JSON_TYPE,
  });
  let body;
  if (options.form) {
    headers.set("Content-Type", "application/x-www-form-urlencoded");
    body = options.form.toString();
  }
  if (options.idempotencyKey) {
    headers.set("Idempotency-Key", options.idempotencyKey);
  }

  const response = await fetch(`https://api.stripe.com${path}`, {
    method: options.method || "GET",
    headers,
    body,
  });
  const data = await readResponseData(response);

  if (!response.ok) {
    const stripeMessage = String(data?.error?.message || "");
    console.error("Stripe request failed", {
      path,
      status: response.status,
      type: data?.error?.type,
      code: data?.error?.code,
      message: stripeMessage,
    });
    const safeMessage = stripeMessage.toLowerCase().includes("portal")
      ? "The Stripe customer portal is not configured yet."
      : "Stripe could not complete the billing request.";
    throw new AppError(
      response.status >= 500 ? 502 : 400,
      "stripe_request_failed",
      safeMessage,
      true,
    );
  }
  return data;
}

async function retrieveStripeSubscription(subscriptionId, env) {
  if (!/^sub_[A-Za-z0-9_]+$/.test(String(subscriptionId || ""))) {
    throw new AppError(
      400,
      "invalid_subscription_id",
      "The Stripe subscription identifier is invalid.",
      false,
    );
  }
  return stripeRequest(
    env,
    `/v1/subscriptions/${encodeURIComponent(subscriptionId)}` +
      `?expand%5B0%5D=items.data.price&expand%5B1%5D=latest_invoice`,
    { method: "GET" },
  );
}

async function handleStripeWebhook(request, env) {
  assertBackendConfig(env, { requireWebhook: true });
  const rawBody = await readLimitedText(request, MAX_WEBHOOK_BYTES);
  const signature = request.headers.get("Stripe-Signature") || "";

  const valid = await verifyStripeSignature(
    rawBody,
    signature,
    env.STRIPE_WEBHOOK_SECRET,
  );
  if (!valid) {
    throw new AppError(400, "invalid_webhook_signature", "Invalid Stripe signature.");
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    throw new AppError(400, "invalid_webhook_json", "Invalid webhook payload.");
  }

  if (!event?.id || !event?.type || !event?.data?.object) {
    throw new AppError(400, "invalid_webhook_event", "Incomplete Stripe event.");
  }
  if (event.livemode !== isLive(env)) {
    throw new AppError(
      400,
      "stripe_mode_mismatch",
      "Stripe object mode does not match the selected environment.",
    );
  }

  if (await isWebhookProcessed(event.id, env)) {
    return jsonResponse({ ok: true, duplicate: true });
  }

  await processStripeEvent(event, env);
  await markWebhookProcessed(event, env);
  return jsonResponse({ ok: true });
}

async function verifyStripeSignature(payload, header, secret) {
  const entries = header.split(",").map((entry) => entry.trim());
  const timestampEntry = entries.find((entry) => entry.startsWith("t="));
  const signatures = entries
    .filter((entry) => entry.startsWith("v1="))
    .map((entry) => entry.slice(3));
  const timestamp = Number(timestampEntry?.slice(2));

  if (!Number.isFinite(timestamp) || signatures.length === 0) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > STRIPE_SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = `${timestamp}.${payload}`;
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signed),
  );
  const expected = bytesToHex(new Uint8Array(digest));
  return signatures.some((candidate) => constantTimeEqual(expected, candidate));
}

async function processStripeEvent(event, env) {
  const object = event.data.object;

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      if (!object.subscription) return;
      const subscriptionId = typeof object.subscription === "string"
        ? object.subscription
        : object.subscription.id;
      const userId = object.client_reference_id || object.metadata?.supabase_user_id;
      await syncStripeSubscription({ id: subscriptionId }, env, userId, event);
      return;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      await syncStripeSubscription(object, env, null, event);
      return;
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const subscriptionId = stripeSubscriptionIdFromInvoice(object);
      if (!subscriptionId) return;
      // The invoice event itself is authoritative for payment outcome. Some
      // Stripe API responses leave subscription.latest_invoice unexpanded even
      // when expansion was requested, so pass the signed event invoice through
      // instead of depending only on a second subscription read.
      await syncStripeSubscription(
        { id: subscriptionId },
        env,
        null,
        event,
        object,
      );
      return;
    }
    default:
      return;
  }
}

async function syncStripeSubscription(
  subscriptionInput,
  env,
  explicitUserId = null,
  eventContext = null,
  invoiceEventObject = null,
) {
  const subscriptionId = subscriptionInput?.id;
  if (!subscriptionId) {
    throw new AppError(
      400,
      "missing_subscription",
      "Stripe event did not include a subscription identifier.",
      false,
    );
  }

  // Capture when this exact Stripe snapshot was observed. The database uses
  // this timestamp under a row lock so a slower, older webhook handler cannot
  // overwrite a newer subscription snapshot that already reached Supabase.
  const subscription = await retrieveStripeSubscription(subscriptionId, env);
  const observedAt = new Date().toISOString();

  if (subscription.livemode !== isLive(env)) {
    throw new AppError(
      400,
      "stripe_mode_mismatch",
      "Stripe object mode does not match the selected environment.",
      false,
    );
  }

  const customerId = typeof subscription.customer === "string"
    ? subscription.customer
    : subscription.customer?.id;
  if (!customerId) {
    throw new AppError(400, "missing_customer", "Stripe subscription has no customer.", false);
  }

  let userId = explicitUserId || subscription.metadata?.supabase_user_id || null;
  if (!isUuid(userId)) {
    const mapping = await findBillingCustomerByStripeId(customerId, env);
    userId = mapping?.user_id || null;
  }
  if (!isUuid(userId)) {
    throw new AppError(
      409,
      "unmapped_subscription",
      "Stripe subscription is not linked to a B.O.T.D. account.",
      false,
    );
  }

  await upsertBillingCustomer(userId, customerId, env);

  const item = subscription.items.data[0];
  const price = item?.price || item?.pricing?.price_details?.price || null;
  const priceId = typeof price === "string" ? price : price?.id;
  const interval = typeof price === "object"
    ? price?.recurring?.interval || item?.plan?.interval || null
    : item?.plan?.interval || null;
  if (!priceId) {
    throw new AppError(400, "missing_price", "Stripe subscription has no price.", false);
  }

  const periodEnd = extractSubscriptionPeriodEnd(subscription);
  const retrievedInvoice =
    subscription.latest_invoice &&
    typeof subscription.latest_invoice === "object" &&
    subscription.latest_invoice.id
      ? subscription.latest_invoice
      : null;
  const signedInvoice =
    invoiceEventObject &&
    typeof invoiceEventObject === "object" &&
    invoiceEventObject.id
      ? invoiceEventObject
      : null;
  const invoice = signedInvoice || retrievedInvoice;
  const eventInvoiceState = invoicePaymentStateFromEvent(eventContext?.type);
  const invoiceState = eventInvoiceState || classifyInvoicePaymentState(invoice);
  const invoiceId = invoiceState ? String(invoice?.id || "") : "";
  const invoiceCreated = Number(invoice?.created || eventContext?.created);
  const eventCreated = Number(eventContext?.created || Math.floor(Date.now() / 1000));
  const eventId = String(
    eventContext?.id || `current-state-${subscription.id}-${crypto.randomUUID()}`,
  );
  const graceDeadline = invoiceState === "failed"
    ? new Date(Date.now() + PAYMENT_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString()
    : null;

  // Subscription snapshot and invoice-payment state are applied atomically in
  // PostgreSQL. Generic subscription events can no longer null a grace period
  // set by invoice.payment_failed, and paid recovery wins over a late failed
  // delivery for the same invoice.
  await dbRpc(env, "apply_stripe_subscription_state", {
    p_subscription_id: subscription.id,
    p_user_id: userId,
    p_customer_id: customerId,
    p_price_id: priceId,
    p_billing_interval: ["month", "year"].includes(interval) ? interval : null,
    p_status: String(subscription.status || "unknown"),
    p_current_period_end: periodEnd ? unixToIso(periodEnd) : null,
    p_cancel_at_period_end: Boolean(subscription.cancel_at_period_end),
    p_livemode: Boolean(subscription.livemode),
    p_observed_at: observedAt,
    p_event_id: eventId,
    p_event_created: Number.isFinite(eventCreated) && eventCreated > 0
      ? Math.trunc(eventCreated)
      : Math.floor(Date.now() / 1000),
    p_invoice_id: invoiceState && invoiceId ? invoiceId : null,
    p_invoice_created:
      invoiceState && Number.isFinite(invoiceCreated) && invoiceCreated > 0
        ? Math.trunc(invoiceCreated)
        : null,
    p_invoice_state: invoiceState,
    p_grace_deadline: graceDeadline,
  });

  await recomputeCoachProEntitlement(userId, env);
}

function invoicePaymentStateFromEvent(eventType) {
  if (eventType === "invoice.payment_failed") return "failed";
  if (eventType === "invoice.paid") return "paid";
  return null;
}

function classifyInvoicePaymentState(invoice) {
  const status = String(invoice?.status || "").toLowerCase();
  if (invoice?.paid === true || status === "paid") return "paid";
  if (["void", "uncollectible"].includes(status)) return "terminal";

  const attempted = invoice?.attempted === true || Number(invoice?.attempt_count || 0) > 0;
  if (status === "open" && invoice?.paid !== true && attempted) return "failed";
  return null;
}

async function recomputeCoachProEntitlement(userId, env) {
  const subscriptions = await dbSelect(env, "subscriptions", {
    select:
      "stripe_subscription_id,status,current_period_end,grace_period_end,livemode",
    user_id: `eq.${userId}`,
    livemode: `eq.${isLive(env)}`,
  });

  const candidates = subscriptions
    .map((subscription) => ({
      subscription,
      accessUntil: subscriptionAccessUntil(subscription),
    }))
    .filter((entry) => entry.accessUntil !== false)
    .sort((a, b) => accessSortValue(b.accessUntil) - accessSortValue(a.accessUntil));
  const chosen = candidates[0] || null;

  await dbWrite(
    env,
    "entitlements",
    [
      {
        user_id: userId,
        entitlement: COACH_PRO,
        active: Boolean(chosen),
        expires_at:
          chosen && chosen.accessUntil instanceof Date
            ? chosen.accessUntil.toISOString()
            : null,
        source_subscription_id: chosen
          ? chosen.subscription.stripe_subscription_id
          : null,
      },
    ],
    {
      onConflict: "user_id,entitlement",
      prefer: "resolution=merge-duplicates,return=minimal",
    },
  );
}

function subscriptionAccessUntil(subscription) {
  const status = String(subscription.status || "");

  // A recorded failed-payment grace deadline is authoritative even when
  // Stripe temporarily leaves the subscription status as active. Never grant
  // the full paid period while an unresolved failed invoice is in grace.
  if (
    ["active", "trialing", "past_due"].includes(status) &&
    subscription.grace_period_end
  ) {
    const date = new Date(subscription.grace_period_end);
    return Number.isFinite(date.getTime()) && date.getTime() > Date.now()
      ? date
      : false;
  }

  if (["active", "trialing"].includes(status)) {
    if (!subscription.current_period_end) return null;
    const date = new Date(subscription.current_period_end);
    return Number.isFinite(date.getTime()) && date.getTime() > Date.now()
      ? date
      : false;
  }
  return false;
}

function extractSubscriptionPeriodEnd(subscription) {
  const candidates = [
    subscription.current_period_end,
    ...(subscription.items?.data || []).map((item) => item.current_period_end),
  ]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  return candidates.length ? Math.max(...candidates) : null;
}

function stripeSubscriptionIdFromInvoice(invoice) {
  const candidates = [
    invoice.subscription,
    invoice.parent?.subscription_details?.subscription,
    invoice.lines?.data?.[0]?.subscription,
    invoice.lines?.data?.[0]?.parent?.subscription_item_details?.subscription,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.startsWith("sub_")) return candidate;
    if (candidate?.id && String(candidate.id).startsWith("sub_")) return candidate.id;
  }
  return null;
}

async function isWebhookProcessed(eventId, env) {
  const rows = await dbSelect(env, "processed_webhook_events", {
    select: "stripe_event_id",
    stripe_event_id: `eq.${eventId}`,
    limit: "1",
  });
  return rows.length > 0;
}

async function markWebhookProcessed(event, env) {
  try {
    await dbWrite(
      env,
      "processed_webhook_events",
      [
        {
          stripe_event_id: event.id,
          event_type: event.type,
          livemode: Boolean(event.livemode),
        },
      ],
      { prefer: "return=minimal" },
    );
  } catch (error) {
    // A duplicate insert can occur if Stripe delivers the same event concurrently.
    if (await isWebhookProcessed(event.id, env)) return;
    throw error;
  }
}

function planForPrice(priceId, env) {
  if (priceId === env.STRIPE_PRICE_MONTHLY) return "monthly";
  if (priceId === env.STRIPE_PRICE_ANNUAL) return "annual";
  return "unknown";
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    emailConfirmed: Boolean(user.email_confirmed_at || user.confirmed_at),
    createdAt: user.created_at || null,
  };
}

function assertSameOrigin(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return;
  const requestOrigin = new URL(request.url).origin;
  if (origin !== requestOrigin) {
    throw new AppError(403, "cross_origin_blocked", "Cross-origin requests are not allowed.");
  }
}

function assertSupabaseAuthConfig(env) {
  assertEnvironmentIsolation(env);
  const base = normalizeSupabaseUrl(env.SUPABASE_URL);
  if (!base || !isPublishableSupabaseKey(env.SUPABASE_PUBLISHABLE_KEY)) {
    throw new AppError(
      503,
      "supabase_not_configured",
      "Supabase authentication is not configured.",
      false,
    );
  }
}

function assertSupabaseDataConfig(env, userMode) {
  assertSupabaseAuthConfig(env);
  if (!userMode && !isBackendSupabaseKey(env.SUPABASE_SECRET_KEY)) {
    throw new AppError(
      503,
      "supabase_backend_not_configured",
      "The Supabase backend secret is not configured.",
      false,
    );
  }
}

function assertStripeConfig(env) {
  assertEnvironmentIsolation(env);
  if (
    typeof env.STRIPE_SECRET_KEY !== "string" ||
    !env.STRIPE_SECRET_KEY.startsWith(isLive(env) ? "sk_live_" : "sk_test_")
  ) {
    throw new AppError(
      503,
      "stripe_mode_key_required",
      "Stripe secret key must match the selected environment.",
      false,
    );
  }
  if (
    !String(env.STRIPE_PRICE_MONTHLY || "").startsWith("price_") ||
    !String(env.STRIPE_PRICE_ANNUAL || "").startsWith("price_") ||
    env.STRIPE_PRICE_MONTHLY === env.STRIPE_PRICE_ANNUAL
  ) {
    throw new AppError(
      503,
      "stripe_live_prices_required",
      "Distinct monthly and annual Stripe Price IDs in the selected mode must be configured.",
      false,
    );
  }
}

function assertBackendConfig(env, options = {}) {
  assertSupabaseDataConfig(env, false);
  assertStripeConfig(env);
  if (
    options.requireWebhook &&
    !String(env.STRIPE_WEBHOOK_SECRET || "").startsWith("whsec_")
  ) {
    throw new AppError(
      503,
      "stripe_webhook_not_configured",
      "The Stripe environment-specific webhook signing secret is not configured.",
      false,
    );
  }
}

function normalizeSupabaseUrl(value) {
  if (typeof value !== "string") return "";
  const cleaned = value.trim().replace(/\/rest\/v1\/?$/i, "").replace(/\/+$/, "");
  try {
    const url = new URL(cleaned);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co")) return "";
    return url.origin;
  } catch {
    return "";
  }
}

function isPublishableSupabaseKey(value) {
  return (
    typeof value === "string" &&
    value.startsWith("sb_publishable_") &&
    value.length > 30
  );
}

function isBackendSupabaseKey(value) {
  return (
    typeof value === "string" &&
    value.startsWith("sb_secret_") &&
    value.length > 30
  );
}

function getAppUrl(env) {
  if (env.APP_URL?.replace(/\/$/, "") !== deployment(env).appUrl) {
    throw new AppError(
      503,
      "invalid_environment_url",
      "The application URL is not configured.",
      false,
    );
  }
  return new URL(env.APP_URL).origin;
}

async function readJson(request) {
  const text = await readLimitedText(request, MAX_JSON_BYTES);
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("not an object");
    }
    return value;
  } catch {
    throw new AppError(400, "invalid_json", "The request body must be valid JSON.");
  }
}

async function readLimitedText(request, maxBytes) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > maxBytes) {
    throw new AppError(413, "request_too_large", "The request body is too large.");
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new AppError(413, "request_too_large", "The request body is too large.");
  }
  return text;
}

async function readResponseData(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 500) };
  }
}

function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (
    email.length < 3 ||
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new AppError(400, "invalid_email", "Enter a valid email address.");
  }
  return email;
}

function validatePassword(value, options = {}) {
  const password = String(value || "");
  const enforceLength = options.enforceLength !== false;
  if (!password || password.length > 128) {
    throw new AppError(400, "invalid_password", "Enter a valid password.");
  }
  if (enforceLength && password.length < 10) {
    throw new AppError(
      400,
      "weak_password",
      "Use a password with at least 10 characters.",
    );
  }
  return password;
}

function requireToken(value, label, minimumLength = 8) {
  const token = String(value || "");
  if (token.length < minimumLength || token.length > 8_192 || /\s/.test(token)) {
    throw new AppError(400, "invalid_session", `The ${label} is invalid.`);
  }
  return token;
}

function sameUserId(left, right) {
  return isUuid(left)
    && isUuid(right)
    && String(left).toLowerCase() === String(right).toLowerCase();
}

function recoveryCookie(userId) {
  if (!isUuid(userId)) {
    throw new AppError(500, "invalid_recovery_context", "Recovery context could not be established.", false);
  }
  return serializeCookie(RECOVERY_COOKIE, String(userId).toLowerCase(), RECOVERY_COOKIE_MAX_AGE_SECONDS);
}

function clearRecoveryCookie() {
  return serializeCookie(RECOVERY_COOKIE, "", 0);
}

function sessionCookies(session) {
  const accessToken = session.access_token;
  const refreshToken = session.refresh_token;
  if (!accessToken || !refreshToken) return [];
  const accessMaxAge = clampInteger(session.expires_in, 60, 86_400, 3_600);
  const refreshMaxAge = 30 * 24 * 60 * 60;
  return [
    serializeCookie(ACCESS_COOKIE, accessToken, accessMaxAge),
    serializeCookie(REFRESH_COOKIE, refreshToken, refreshMaxAge),
  ];
}

function clearSessionCookies() {
  return [
    serializeCookie(ACCESS_COOKIE, "", 0),
    serializeCookie(REFRESH_COOKIE, "", 0),
    clearRecoveryCookie(),
  ];
}

function serializeCookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax; Priority=High`;
}

function parseCookies(header) {
  const result = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
}

function jsonResponse(data, status = 200, extraHeaders = null) {
  const headers = new Headers(extraHeaders || {});
  headers.set("Content-Type", JSON_TYPE);
  headers.set("Cache-Control", "private, no-store, max-age=0");
  return new Response(JSON.stringify(data), { status, headers });
}

function jsonResponseWithCookies(data, status, cookies) {
  const response = jsonResponse(data, status);
  const headers = new Headers(response.headers);
  appendCookies(headers, cookies);
  return new Response(response.body, { status: response.status, headers });
}

function redirectResponse(location, cookies = []) {
  const headers = new Headers({
    Location: location,
    "Cache-Control": "private, no-store, max-age=0",
  });
  appendCookies(headers, cookies);
  return new Response(null, { status: 303, headers });
}

function appendCookies(headers, cookies) {
  for (const cookie of cookies || []) headers.append("Set-Cookie", cookie);
}

function methodNotAllowed(methods) {
  return jsonResponse(
    { ok: false, error: "method_not_allowed", message: "Method not allowed." },
    405,
    { Allow: methods.join(", ") },
  );
}

function addResponseHeaders(response, requestId) {
  const headers = new Headers(response.headers);
  headers.set("X-Request-ID", requestId);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("X-Frame-Options", "SAMEORIGIN");

  const contentType = headers.get("Content-Type") || "";
  if (contentType.includes("text/html")) {
    headers.set(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
    );
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function normalizeError(error) {
  if (error instanceof AppError) return error;
  // Adapter errors contain only fixed, non-secret messages and known codes.
  if (error?.name === "IdentityError") {
    const status = { authentication_required: 401, mfa_required: 403, invalid_mfa_code: 400,
      policy_unavailable: 503, provider_unavailable: 502 }[error.code];
    if (status) return new AppError(status, error.code, error.message);
  }
  return new AppError(
    500,
    "internal_error",
    error instanceof Error ? error.message : "Internal error",
    false,
  );
}

function normalizePath(pathname) {
  if (pathname === "/") return "/";
  return pathname.replace(/\/{2,}/g, "/").replace(/\/$/, "") || "/";
}

function unixToIso(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Date(value * 1000).toISOString();
}

function accessSortValue(value) {
  if (value === null) return Number.MAX_SAFE_INTEGER;
  if (value instanceof Date) return value.getTime();
  return 0;
}

function clampInteger(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || ""),
  );
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let result = 0;
  for (let index = 0; index < left.length; index += 1) {
    result |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return result === 0;
}


// B.O.T.D. V7 account-scoped cloud library API.
// Uses the user's Supabase JWT and RLS, never a service-role key.
// Editable JSON endpoints are paid-coach-only; team members have no route to source.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLOUD_BODY_LIMIT = 300_000;
const CLOUD_PLAY_LIMIT = 262_144;
const NAME_LIMIT = 180;

function title(value, AppError) {
  const output = typeof value === "string" ? value.trim() : "";
  if (!output || output.length > NAME_LIMIT) {
    throw new AppError(400, "invalid_title", "Enter a name of 1 to 180 characters.");
  }
  return output;
}
function uuid(value, AppError) {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new AppError(400, "invalid_id", "A valid play or playbook ID is required.");
  }
  return value.toLowerCase();
}
async function cloudBody(request, AppError) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > CLOUD_BODY_LIMIT) {
    throw new AppError(413, "play_too_large", "Cloud saves must be smaller than 300 KB.");
  }
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > CLOUD_BODY_LIMIT) {
    throw new AppError(413, "play_too_large", "Cloud saves must be smaller than 300 KB.");
  }
  let data;
  try { data = JSON.parse(raw); } catch {
    throw new AppError(400, "invalid_json", "The request must contain valid JSON.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new AppError(400, "invalid_json", "The request must contain a JSON object.");
  }
  return data;
}
function content(value, AppError) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError(400, "invalid_play", "A play must contain a JSON object.");
  }
  if (new TextEncoder().encode(JSON.stringify(value)).length > CLOUD_PLAY_LIMIT) {
    throw new AppError(413, "play_too_large", "This play exceeds the 256 KB cloud limit. Remove embedded images.");
  }
  const generic={...value};delete generic.teams;delete generic.rosters;
  return generic;
}
async function cloudDb(env, token, tablePath, options, deps) {
  deps.assertSupabaseDataConfig(env, true);
  const headers = new Headers({
    apikey: env.SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    "Accept-Profile": "public",
    "Content-Profile": "public",
  });
  const method = options.method || "GET";
  if (method !== "GET") {
    headers.set("Content-Type", "application/json");
    headers.set("Prefer", "return=representation");
  }
  const suffix = options.query ? `?${new URLSearchParams(options.query).toString()}` : "";
  const url = `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${tablePath}${suffix}`;
  const response = await fetch(url, {
    method, headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  let data;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok) {
    // Terminal deletion and stale-destination conflicts must not loop in the offline journal.
    if (data?.code === "55000" || (data?.code === "42501" && ["Destination unavailable","Source unavailable","Source version unavailable","playbook not found or not writable"].includes(data?.message))) {
      throw new deps.AppError(409,"revision_conflict","The saved item or its destination is no longer available. Your local recovery copy is retained.");
    }
    // Do not expose database details, table names, or contents to browsers.
    throw new deps.AppError(
      response.status === 401 || response.status === 403 ? 403 : 502,
      "cloud_storage_unavailable",
      "Cloud library could not complete the request.",
      false,
    );
  }
  return data;
}

async function handleCloudPlaybooks(request, env, path, deps) {
  const session = await deps.requireSession(request, env);
  const allowed = await deps.userHasCoachProAccess(session.user.id, env, session.accessToken);
  if (!allowed) {
    throw new deps.AppError(403, "coach_subscription_required",
      "Cloud playbook editing requires a paid coach account.");
  }
  const reply = (data, status = 200) => deps.jsonResponseWithCookies(data, status, session.cookieHeaders);
  const query = (table, params) => cloudDb(env, session.accessToken, table,
    { query: params }, deps);
  const rpc = (name, body) => cloudDb(env, session.accessToken, `rpc/${name}`,
    { method: "POST", body }, deps);

  if (path === "/api/cloud/team-profile") {
    if (request.method === "GET") {
      const rows = await query("botd_team_profiles", {
        select: "profile,revision", owner_id: `eq.${session.user.id}`, limit:"1",
      });
      return reply({ok:true,profile:rows?.[0]||null});
    }
    if (request.method === "PUT") {
      const body=await cloudBody(request,deps.AppError);
      const revision=body.expectedRevision;
      if(!Number.isSafeInteger(revision)||revision<0)throw new deps.AppError(400,"invalid_revision","A valid expected profile revision is required.");
      const profile=body.profile;
      if(!profile||!Array.isArray(profile.teams)||profile.teams.length!==2||!Array.isArray(profile.rosters?.A)||!Array.isArray(profile.rosters?.B)||new TextEncoder().encode(JSON.stringify(profile)).length>120000)throw new deps.AppError(400,"invalid_profile","Invalid or oversized team profile.");
      for(const roster of [profile.rosters.A,profile.rosters.B]){
        const invalid=roster.some(p=>!p||typeof p!=="object"||(p.captain===true&&p.alternate===true)||((p.role==="coach"||p.role==="manager")&&(p.captain===true||p.alternate===true)));
        if(invalid||roster.filter(p=>p?.captain===true).length>1||roster.filter(p=>p?.alternate===true).length>3)throw new deps.AppError(400,"invalid_leadership","Each team may have at most one Captain and three Alternate Captains, with one leadership role per player.");
      }
      const rows=await rpc("botd_save_team_profile",{p_profile:profile,p_expected_revision:revision});
      if(!Array.isArray(rows)||!rows.length)throw new deps.AppError(409,"revision_conflict","Your team profile changed on another device.");
      return reply({ok:true,revision:rows[0].revision});
    }
  }

  if (path === "/api/cloud/playbooks") {
    if (request.method === "GET") {
      const rows = await query("botd_playbooks", {
        select: "id,name,description,revision,updated_at,created_at",
        archived_at: "is.null", order: "updated_at.desc", limit: "100",
      });
      return reply({ ok: true, playbooks: rows });
    }
    if (request.method === "POST") {
      const body = await cloudBody(request, deps.AppError);
      const name = title(body.name, deps.AppError);
      const description = typeof body.description === "string" ? body.description.trim() : "";
      if (description.length > 2048) {
        throw new deps.AppError(400, "invalid_description", "Description is too long.");
      }
      const rows = await cloudDb(env, session.accessToken, "botd_playbooks", {
        method: "POST", body: { owner_id: session.user.id, name, description },
      }, deps);
      return reply({ ok: true, playbook: rows?.[0] || null }, 201);
    }
  }

  if (path === "/api/cloud/teams" && request.method === "GET") {
    const rows = await query("botd_teams", {
      select: "id,name,updated_at", order: "updated_at.desc", limit: "100",
    });
    return reply({ ok: true, teams: rows });
  }

  const bookEntries = path.match(/^\/api\/cloud\/playbooks\/([0-9a-f-]{36})\/plays$/i);
  if (bookEntries && request.method === "GET") {
    const playbookId = uuid(bookEntries[1], deps.AppError);
    const activeBook=await query("botd_playbooks",{select:"id",id:"eq."+playbookId,owner_id:"eq."+session.user.id,archived_at:"is.null",limit:"1"});
    if(!activeBook?.length)throw new deps.AppError(404,"playbook_not_found","Playbook not found.");
    const rows = await query("botd_playbook_entries", {
      select: "play_id,sort_order,botd_plays!inner(id,title,kind,revision,committed_version,updated_at,card_counts)",
      "botd_plays.archived_at":"is.null", playbook_id: `eq.${playbookId}`, order: "sort_order.asc", limit: "200",
    });
    return reply({ ok: true, plays: rows });
  }

  if (path === "/api/cloud/plays" && request.method === "POST") {
    const body = await cloudBody(request, deps.AppError);
    const playbookId = uuid(body.playbookId, deps.AppError);
    const name = title(body.title, deps.AppError);
    const kind = body.kind === "drill" ? "drill" : "play";
    const payload=content(body.content,deps.AppError);
    let rows,sourceId=null;
    if(body.sourceVersionId!==undefined||body.sourcePlayId!==undefined){
      sourceId=body.sourceVersionId;
      if(!sourceId){
        const sourcePlayId=uuid(body.sourcePlayId,deps.AppError);
        const version=Number(body.sourceVersionNumber);
        if(!Number.isSafeInteger(version)||version<1)throw new deps.AppError(400,"invalid_version","Select a committed source version.");
        const source=await query("botd_play_versions",{select:"id",play_id:`eq.${sourcePlayId}`,version_number:`eq.${version}`,limit:"1"});
        if(!source?.length)throw new deps.AppError(404,"version_not_found","Source version not found.");
        sourceId=source[0].id;
      }
      sourceId=uuid(sourceId,deps.AppError);
    }
    if(body.requestId!==undefined){
      rows=await rpc("botd_save_play_once",{p_request:uuid(body.requestId,deps.AppError),p_book:playbookId,p_play:null,p_expected:null,p_source:sourceId,p_title:name,p_kind:kind,p_content:payload,p_commit:true});
    }else if(sourceId){
      rows=await rpc("botd_copy_own_version",{p_version:sourceId,p_book:playbookId,p_title:name,p_kind:kind,p_content:payload});
    }else{
      rows=await rpc("botd_cloud_create_play",{p_playbook_id:playbookId,p_title:name,p_kind:kind,p_content:payload});
    }
    if (!Array.isArray(rows) || !rows.length) {
      throw new deps.AppError(502, "cloud_save_failed", "Could not save this play.");
    }
    return reply({ ok: true, play: {...rows[0],committed_version:rows[0].committed_version||1} }, 201);
  }

  if(path==="/api/cloud/trash"&&request.method==="GET"){
    const offset=Number(new URL(request.url).searchParams.get("offset")||0);
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new deps.AppError(400,"invalid_offset","Invalid trash page.");
    const filter={owner_id:"eq."+session.user.id,archived_at:"not.is.null",order:"archived_at.desc,id.asc",limit:"51",offset:String(offset)};
    const [books,plays]=await Promise.all([
      query("botd_playbooks",{select:"id,name,revision,archived_at",...filter}),
      query("botd_plays",{select:"id,title,kind,revision,committed_version,archived_at",...filter}),
    ]);
    const now=Date.now();
    const expiry=row=>{
      const date=Date.parse(row.archived_at)+30*86400000;
      return {...row,expires_at:Number.isFinite(date)?new Date(date).toISOString():null,days_remaining:Number.isFinite(date)?Math.max(0,Math.ceil((date-now)/86400000)):0};
    };
    return reply({ok:true,plays:(plays||[]).slice(0,50).map(expiry),playbooks:(books||[]).slice(0,50).map(expiry),nextOffset:plays?.length>50||books?.length>50?offset+50:null});
  }
  if(path==="/api/cloud/trash/purge"&&request.method==="POST"){
    const body=await cloudBody(request,deps.AppError);
    if(body.confirm!==true||!["play","playbook","all"].includes(body.kind))throw new deps.AppError(400,"confirmation_required","Confirm permanent deletion.");
    const all=body.kind==="all",revision=all?null:body.expectedRevision;
    if(!all&&(!Number.isSafeInteger(revision)||revision<1))throw new deps.AppError(400,"invalid_revision","Expected revision required.");
    const count=await rpc("botd_delete_trash",{p_kind:body.kind,p_id:all?null:uuid(body.id,deps.AppError),p_expected:revision});
    if(!Number.isInteger(count)||count<0)throw new deps.AppError(502,"cloud_storage_unavailable","Deletion was not confirmed.");
    if(!all&&count===0)throw new deps.AppError(409,"revision_conflict","This deleted item changed or is no longer available. Refresh Recently Deleted.");
    return reply({ok:true,deleted:count});
  }
  const bookArchiveMatch=path.match(/^\/api\/cloud\/playbooks\/([0-9a-f-]{36})\/(archive|unarchive)$/i);
  if(bookArchiveMatch&&request.method==="POST"){
    const id=uuid(bookArchiveMatch[1],deps.AppError),body=await cloudBody(request,deps.AppError),rev=body.expectedRevision;
    if(!Number.isSafeInteger(rev)||rev<1)throw new deps.AppError(400,"invalid_revision","Expected revision required.");
    const rows=await rpc("botd_set_playbook_archived",{p_book:id,p_expected:rev,p_archive:bookArchiveMatch[2]==="archive"});
    if(!rows?.length)throw new deps.AppError(409,"revision_conflict","The playbook changed or is unavailable.");
    return reply({ok:true,playbook:rows[0]});
  }
  const archiveMatch=path.match(/^\/api\/cloud\/plays\/([0-9a-f-]{36})\/(archive|unarchive)$/i);
  if(archiveMatch&&request.method==="POST"){
    const playId=uuid(archiveMatch[1],deps.AppError),body=await cloudBody(request,deps.AppError),rev=Number(body.expectedRevision);
    if(!Number.isSafeInteger(rev)||rev<1)throw new deps.AppError(400,"invalid_revision","Expected revision required.");
    const rows=await rpc("botd_set_play_archived",{p_play:playId,p_expected:rev,p_archive:archiveMatch[2]==="archive"});
    if(!rows?.length)throw new deps.AppError(409,"revision_conflict","The play changed or is unavailable. Refresh the library or Recently Deleted.");
    return reply({ok:true,play:rows[0]});
  }

  const versionList=path.match(/^\/api\/cloud\/plays\/([0-9a-f-]{36})\/versions$/i);
  if(versionList&&request.method==="GET"){
    const playId=uuid(versionList[1],deps.AppError);
    const ownerPlay=await query("botd_plays",{select:"id,committed_version,revision",id:`eq.${playId}`,archived_at:"is.null",limit:"1"});
    if(!ownerPlay?.length)throw new deps.AppError(404,"play_not_found","Play not found.");
    const rawOffset=Number(new URL(request.url).searchParams.get("offset")||0);
    if(!Number.isSafeInteger(rawOffset)||rawOffset<0||rawOffset>100000)throw new deps.AppError(400,"invalid_offset","Invalid history page.");
    const versions=await query("botd_play_versions",{select:"id,version_number,title,kind,created_at,content_sha256",play_id:`eq.${playId}`,order:"version_number.desc",limit:"51",offset:String(rawOffset)});
    const sources=await query("botd_play_sources",{select:"source_version_id,source_play_id,source_version_number,source_title,source_content_sha256,contribution,created_at,botd_play_versions(id,play_id,version_number,title)",derived_play_id:`eq.${playId}`});
    return reply({ok:true,versions:(versions||[]).slice(0,50),nextOffset:versions?.length>50?rawOffset+50:null,sources:sources||[],play:ownerPlay[0]});
  }
  const versionMatch=path.match(/^\/api\/cloud\/plays\/([0-9a-f-]{36})\/versions\/([0-9a-f-]{36})(?:\/(restore|fork))?$/i);
  if(versionMatch){
    const playId=uuid(versionMatch[1],deps.AppError),versionId=uuid(versionMatch[2],deps.AppError),action=versionMatch[3];
    const activePlay=await query("botd_plays",{select:"id",id:"eq."+playId,archived_at:"is.null",limit:"1"});
    if(!activePlay?.length)throw new deps.AppError(404,"play_not_found","Play not found.");
    const versions=await query("botd_play_versions",{select:"id,play_id,version_number,title,kind,created_at,content,content_sha256",id:`eq.${versionId}`,play_id:`eq.${playId}`,limit:"1"});
    if(!versions?.length)throw new deps.AppError(404,"version_not_found","Version not found.");
    const version=versions[0];
    if(!action&&request.method==="GET")return reply({ok:true,version});
    if(action==="restore"&&request.method==="POST"){
      const body=await cloudBody(request,deps.AppError),rev=Number(body.expectedRevision);
      if(!Number.isSafeInteger(rev)||rev<1)throw new deps.AppError(400,"invalid_revision","Expected revision required.");
      const rows=await rpc("botd_restore_play_version",{p_play_id:playId,p_version_id:versionId,p_expected_revision:rev});
      if(!rows?.length)throw new deps.AppError(409,"revision_conflict","The current draft changed. Reopen it before restoring.");
      return reply({ok:true,play:rows[0],version});
    }
    if(action==="fork"&&request.method==="POST"){
      const body=await cloudBody(request,deps.AppError);
      const book=uuid(body.playbookId,deps.AppError),name=title(body.title,deps.AppError);
      const rows=body.requestId===undefined?await rpc("botd_fork_own_version",{p_source_version:versionId,p_book:book,p_title:name}):await rpc("botd_save_play_once",{p_request:uuid(body.requestId,deps.AppError),p_book:book,p_play:null,p_expected:null,p_source:versionId,p_title:name,p_kind:version.kind,p_content:version.content,p_commit:true});
      if(!rows?.length)throw new deps.AppError(502,"cloud_save_failed","Could not fork this version.");
      return reply({ok:true,play:{...rows[0],committed_version:1}},201);
    }
  }

  const playMatch = path.match(/^\/api\/cloud\/plays\/([0-9a-f-]{36})$/i);
  if (playMatch) {
    const playId = uuid(playMatch[1], deps.AppError);
    if (request.method === "GET") {
      const rows = await query("botd_plays", {
        select: "id,title,kind,content,revision,committed_version,updated_at",
        id: `eq.${playId}`, archived_at: "is.null", limit: "1",
      });
      if (!rows?.length) throw new deps.AppError(404, "play_not_found", "Play not found.");
      const play=rows[0];
      const versions=await query("botd_play_versions",{select:"title,kind,content",play_id:`eq.${playId}`,version_number:`eq.${play.committed_version||1}`,limit:"1"});
      const latest=versions?.[0];
      const comparable=v=>{const c={...v};delete c.id;delete c.savedAt;return JSON.stringify(c)};
      const draftChanged=!latest||latest.title!==play.title||latest.kind!==play.kind||comparable(latest.content)!==comparable(play.content);
      return reply({ ok: true, play, draftChanged });
    }
    if (request.method === "PUT") {
      const body = await cloudBody(request, deps.AppError);
      const revision = Number(body.expectedRevision);
      if (!Number.isSafeInteger(revision) || revision < 1) {
        throw new deps.AppError(400, "invalid_revision", "A valid expected revision is required.");
      }
      let kind=body.kind==="drill"?"drill":body.kind==="play"?"play":null;
      if(!kind){const current=await query("botd_plays",{select:"kind",id:`eq.${playId}`,limit:"1"});if(!current?.length)throw new deps.AppError(404,"play_not_found","Play not found.");kind=current[0].kind==="drill"?"drill":"play"}
      const name=title(body.title,deps.AppError),payload=content(body.content,deps.AppError);
      const rows = body.requestId===undefined?await rpc("botd_save_play_draft", {
        p_play_id: playId, p_expected_revision: revision,p_title:name,p_kind:kind,p_content:payload,p_commit:body.commit!==false,
      }):await rpc("botd_save_play_once",{p_request:uuid(body.requestId,deps.AppError),p_book:null,p_play:playId,p_expected:revision,p_source:null,p_title:name,p_kind:kind,p_content:payload,p_commit:body.commit!==false});
      if (!Array.isArray(rows) || !rows.length) {
        throw new deps.AppError(409, "revision_conflict",
          "This play changed on another device. Reload or save a new copy.");
      }
      return reply({ ok: true, play: rows[0] });
    }
  }

  throw new deps.AppError(404, "not_found", "Cloud library endpoint not found.");
}
