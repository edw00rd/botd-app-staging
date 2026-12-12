/*
 * B.O.T.D. Playbook Studio — shared identity MFA adapter
 * Copyright © 2026 FENRIR LLC. All rights reserved.
 *
 * REVIEW ONLY: not imported by the Worker yet. Dependencies must use the
 * caller's provider token, never a service-role key. The Worker must keep
 * returned credentials in host-only HttpOnly cookies, prevent refresh races,
 * enforce same-origin requests, and guard every protected route separately.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOTP = /^\d{6}$/;

/** Generic, non-secret error; map to a no-store response at the Worker boundary. */
export class IdentityError extends Error {
    constructor(code, message) {
        super(message);
        this.name = "IdentityError";
        this.code = code;
    }
}

/**
 * Interpret the self-only database RPC result. A malformed or contradictory
 * response cannot open an application route. Provider outages are not treated
 * as proof of identity; existing local work must remain intact.
 */
export function interpretAssurance(value) {
    if (value?.state === "denied") return { state: "denied" };
    const flags = ["required", "protected", "aal2", "fresh", "enrollment_allowed"];
    if (!["verified", "mfa_pending"].includes(value?.state)
        || flags.some(flag => typeof value[flag] !== "boolean")
        || (value.protected && !value.required)
        || (value.enrollment_allowed && (value.protected || value.aal2 || !value.fresh))
        || (value.aal2 && !value.required)
        || (value.state === "verified" && value.required && !value.aal2)
        || (value.state === "mfa_pending" && (!value.required || value.aal2))) {
        throw new IdentityError("policy_unavailable", "Account security could not be verified.");
    }
    return Object.fromEntries(["state", ...flags].map(key => [key, value[key]]));
}

/** Require verified ordinary-account assurance before any application action. */
export function requireVerifiedAssurance(value) {
    const assurance = interpretAssurance(value);
    if (assurance.state !== "verified") {
        throw new IdentityError(
            assurance.state === "mfa_pending" ? "mfa_required" : "authentication_required",
            "Complete account verification to continue."
        );
    }
    return assurance;
}

/**
 * Construct the MFA adapter for one server request. It does not own cookies,
 * refresh tokens or the authenticated UI. rpc(token, name) and
 * auth(token, path, options) must validate provider responses and return data
 * (not raw responses). No mutable cross-request state is kept here.
 */
export function createMfaAdapter({ rpc, auth, makeLabel }) {
    /**
     * Resolve the current account and provider-backed policy together.
     * The expected user is the identity verified by the Worker's session
     * resolver, not a browser-provided identifier. Do not pass recovery tokens.
     */
    async function readStatus(session) {
        if (!session?.accessToken || !UUID.test(session.user?.id || "") || session.recovery) {
            throw new IdentityError("authentication_required", "Sign in again to continue.");
        }
        const assurance = interpretAssurance(
            await rpc(session.accessToken, "fenrir_playbook_assurance")
        );
        if (assurance.state === "denied") {
            throw new IdentityError("authentication_required", "Sign in again to continue.");
        }

        const user = await auth(session.accessToken, "/user", { method: "GET" });
        if (user?.id !== session.user.id) {
            throw new IdentityError("authentication_required", "Account session changed.");
        }
        const factors = user.factors ?? [];
        if (!Array.isArray(factors)) {
            throw new IdentityError("policy_unavailable", "Authenticator status unavailable.");
        }
        return {
            assurance,
            factors: factors.filter(factor =>
                UUID.test(factor?.id || "")
                && factor.factor_type === "totp"
                && ["verified", "unverified"].includes(factor.status)
            ).map(factor => ({
                id: factor.id,
                status: factor.status,
                label: String(factor.friendly_name || "Authenticator app").slice(0, 100)
            }))
        };
    }

    /** Only initial fresh enrollment or fresh existing AAL2 can add a factor. */
    function mayEnroll(assurance) {
        return assurance.fresh && (assurance.enrollment_allowed || assurance.aal2);
    }

    /** Provide minimal status for the UI; never include a setup secret or tokens. */
    async function status(session) {
        const current = await readStatus(session);
        return {
            ...current.assurance,
            canEnroll: mayEnroll(current.assurance),
            factors: current.factors.filter(factor => factor.status === "verified")
                .map(({ id, label }) => ({ id, label }))
        };
    }

    /**
     * Ask Supabase to create a TOTP factor. The setup secret is returned only
     * to the authorized enrollment UI in a no-store response; never log it.
     * A protected account missing its factors cannot enroll using password alone.
     */
    async function enroll(session) {
        const current = await readStatus(session);
        if (!mayEnroll(current.assurance)) {
            throw new IdentityError("mfa_required", "Verify an existing authenticator first.");
        }
        const data = await auth(session.accessToken, "/factors", {
            method: "POST",
            body: { factor_type: "totp", friendly_name: makeLabel() }
        });
        if (!UUID.test(data?.id || "") || typeof data?.totp?.secret !== "string"
            || !data.totp.secret || data.totp.secret.length > 256) {
            throw new IdentityError("provider_unavailable", "Authenticator setup unavailable.");
        }
        // A protected account must obtain a short-lived, same-session approval
        // before the setup secret is returned. Provider enrollment alone grants
        // no trust; failure leaves the new factor unapproved.
        if (current.assurance.protected
            && await rpc(session.accessToken, "fenrir_begin_mfa_factor_add", { p_factor: data.id }) !== true) {
            throw new IdentityError("mfa_required", "Sign in with your existing authenticator before adding a backup.");
        }
        return { id: data.id, secret: data.totp.secret };
    }

    /**
     * Challenge an owned factor, verify the six-digit code with Supabase,
     * validate the resulting identity and AAL2 independently through the
     * shared RPC, then persist sticky protection before returning credentials
     * to the Worker. Never return these credentials directly to the browser.
     * Existing protection is not cleared if confirmation fails.
     */
    async function verify(session, factorId, code) {
        if (typeof factorId !== "string" || !UUID.test(factorId)
            || typeof code !== "string" || !TOTP.test(code)) {
            throw new IdentityError("invalid_mfa_code", "Enter a valid six-digit authenticator code.");
        }
        const current = await readStatus(session);
        const factor = current.factors.find(item => item.id === factorId);
        if (!factor || (factor.status === "unverified" && !mayEnroll(current.assurance))) {
            throw new IdentityError("mfa_required", "Choose an available authenticator.");
        }
        const path = "/factors/" + factorId;
        const challenge = await auth(session.accessToken, path + "/challenge", {
            method: "POST", body: {}
        });
        if (!UUID.test(challenge?.id || "")) {
            throw new IdentityError("provider_unavailable", "Authenticator challenge unavailable.");
        }
        const verified = await auth(session.accessToken, path + "/verify", {
            method: "POST", body: { challenge_id: challenge.id, code }
        });
        if (typeof verified?.access_token !== "string" || !verified.access_token
            || typeof verified?.refresh_token !== "string" || !verified.refresh_token) {
            throw new IdentityError("provider_unavailable", "Authenticator verification did not return a session.");
        }
        const newSession = {
            accessToken: verified.access_token,
            user: session.user,
            recovery: false
        };
        // Finish a previously approved backup before ordinary assurance is
        // evaluated. A newly verified but unapproved factor remains denied.
        if (current.assurance.protected && factor.status === "unverified"
            && await rpc(verified.access_token, "fenrir_finish_mfa_factor_add", { p_factor: factorId }) !== true) {
            throw new IdentityError("mfa_required", "Backup authenticator approval expired. Sign in again.");
        }
        const result = await readStatus(newSession);
        if (result.assurance.state !== "verified" || !result.assurance.aal2) {
            throw new IdentityError("mfa_required", "Second-factor verification could not be confirmed.");
        }
        if (!result.assurance.protected
            && await rpc(verified.access_token, "fenrir_confirm_playbook_mfa") !== true) {
            throw new IdentityError("policy_unavailable", "MFA protection could not be confirmed.");
        }

        // Recheck after confirmation so a stale or retired session is not
        // accepted merely because the provider returned new tokens.
        const final = requireVerifiedAssurance(
            await rpc(verified.access_token, "fenrir_playbook_assurance")
        );
        if (!final.aal2 || !final.protected) {
            throw new IdentityError("policy_unavailable", "MFA protection could not be confirmed.");
        }
        return {
            access_token: verified.access_token,
            refresh_token: verified.refresh_token,
            expires_in: verified.expires_in
        };
    }

    return { status, enroll, verify };
}
