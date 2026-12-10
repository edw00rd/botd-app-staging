/*
 * Copyright © 2026 FENRIR LLC. All rights reserved.
 * Shared account recovery, review only. Supabase verifies codes/passwords;
 * the database binds a verified recovery transaction to one provider session.
 * This module never issues ordinary credentials or stores a password or OTP.
 */
import { IdentityError } from "./identity-mfa.js";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const denied = () => new IdentityError("authentication_required","Recovery verification expired. Request a new code.");

/** Build a request-local adapter. All dependencies must use verified provider
 * responses; register is backend-only and never accepts browser token input. */
export function createRecoveryAdapter({ auth, rpc, register, sessionId }) {
    async function available() {
        return (await rpc(null,"academy_recovery_available")) === true;
    }
    /** Neutral response avoids revealing whether the email is registered. */
    async function requestCode(email) {
        if (!await available()) throw new IdentityError("policy_unavailable","Recovery is unavailable.");
        await auth(null,"/recover",{method:"POST",body:{email},neutral:true});
        return true;
    }
    /** Validate provider-issued access token and minimal own-factor status. */
    async function context(token) {
        if (typeof token !== "string" || !token) throw denied();
        const user = await auth(token,"/user",{method:"GET"});
        const sid = sessionId(token);
        if (!UUID.test(user?.id || "") || !UUID.test(sid || "")) throw denied();
        const status = await rpc(token,"academy_recovery_status");
        if (typeof status?.required !== "boolean" || typeof status?.satisfied !== "boolean"
            || !Array.isArray(status.factors) || (!status.required && !status.satisfied)) {
            throw new IdentityError("policy_unavailable","Recovery security could not be confirmed.");
        }
        const factors = status.factors.filter(f=>UUID.test(f?.id || "")).map(f=>({id:f.id}));
        return { accountId:user.id, sessionId:sid, required:status.required,satisfied:status.satisfied,factors };
    }
    /** Only the provider response to type=recovery can create this transaction.
     * No browser-supplied token adoption and no refresh token returned. */
    async function verifyEmail(email,code) {
        if (typeof code !== "string" || !/^\d{8}$/.test(code)) throw new IdentityError("invalid_mfa_code","Enter the eight-digit email code.");
        if (!await available()) throw new IdentityError("policy_unavailable","Recovery is unavailable.");
        const result=await auth(null,"/verify",{method:"POST",body:{email,token:code,type:"recovery"}});
        const token=result?.access_token;
        if (typeof token !== "string" || !UUID.test(result?.user?.id || "")) throw denied();
        const user=await auth(token,"/user",{method:"GET"});
        const sid=sessionId(token);
        if (user?.id !== result.user.id || !UUID.test(sid || "")) throw denied();
        if (await register(user.id,sid)!==true) throw denied();
        return {token,status:await context(token)};
    }
    /** Check current session and identity on every mutation, including a stale
     * tab's form. The provider's new token must retain the same binding. */
    function checkBinding(status,binding) {
        if (binding?.accountId!==status.accountId || binding?.sessionId!==status.sessionId) {
            throw denied();
        }
    }
    async function verifyFactor(token,binding,factorId,code) {
        const status=await context(token);
        checkBinding(status,binding);
        if (!status.required || status.satisfied || !UUID.test(factorId || "")
            || !status.factors.some(f=>f.id===factorId) || typeof code!=="string" || !/^\d{6}$/.test(code)) {
            throw new IdentityError("invalid_mfa_code","Enter a valid existing authenticator code.");
        }
        const path="/factors/"+factorId;
        const challenge=await auth(token,path+"/challenge",{method:"POST",body:{}});
        if (!UUID.test(challenge?.id || "")) throw denied();
        const result=await auth(token,path+"/verify",{method:"POST",body:{challenge_id:challenge.id,code}});
        const next=result?.access_token;
        const updated=await context(next);
        checkBinding(updated,status);
        if (!updated.satisfied) throw denied();
        return {token:next,status:updated};
    }
    /** Consume one verified reset attempt and retire prior application sessions
     * before updating the password. Provider may revoke the recovery token
     * during update. Never pretend an unconfirmed provider result succeeded. */
    async function reset(token,binding,password) {
        if (typeof password!=="string" || [...password].length<15 || new TextEncoder().encode(password).length>72) {
            throw new IdentityError("invalid_mfa_code","Use at least 15 characters and at most 72 UTF-8 bytes.");
        }
        const status=await context(token);
        checkBinding(status,binding);
        if (!status.satisfied) throw new IdentityError("mfa_required","Verify an existing authenticator.");
        if (await rpc(token,"fenrir_begin_recovery_reset")!==true) throw denied();
        let passwordChanged=false,globalSignout=false;
        try {
            const user=await auth(token,"/user",{method:"PUT",body:{password}});
            passwordChanged=user?.id===status.accountId;
        } catch { /* A lost response is ambiguous; require fresh sign-in or recovery. */ }
        try {
            await auth(token,"/logout?scope=global",{method:"POST",body:{}});
            globalSignout=true;
        } catch { /* The database cutoff already protects application sessions. */ }
        return {passwordChanged,priorSessionsRetired:true,globalSignout};
    }
    return {available,requestCode,context,verifyEmail,verifyFactor,reset};
}
