/* Copyright © 2026 FENRIR LLC. All rights reserved. */
"use strict";
(() => {
    const el = id => document.getElementById(id);
    const forms = ["requestRecovery","verifyRecovery","verifyFactor","resetRecovery"];
    let email = "", binding = null, busy = false, ended = false, generation = 0;
    const say = message => { el("recoveryStatus").textContent = message; };
    function show(id) { for (const form of forms) el(form).hidden = form !== id; }

    // The browser holds no provider tokens. Only an account/session binding
    // lives in this page; the Worker uses a separate HttpOnly recovery cookie.
    async function api(action, body) {
        const response = await fetch("/api/auth/recovery/" + action, {
            method:body===undefined?"GET":"POST",
            credentials:"same-origin",cache:"no-store",redirect:"error",
            headers:{"Content-Type":"application/json"},
            ...(body===undefined?{}:{body:JSON.stringify(body)})
        });
        const data = await response.json().catch(()=>null);
        if (!response.ok || data?.ok!==true) throw Error(data?.message || "Recovery unavailable. Try again.");
        return data;
    }

    /** Clear form material on termination without clearing any app storage. */
    function finish(message) {
        generation++;
        ended = true;
        email = "";
        binding = null;
        for (const id of ["email","emailCode","factorCode","password","confirm"]) el(id).value="";
        el("factor").replaceChildren();
        show(null);
        el("cancel").hidden=true;
        el("returnLinks").hidden=false;
        say(message);
    }
    /** Prevent duplicate submissions within this page; the database handles
     * cross-tab/replayed reset requests with its one-time transaction. */
    async function run(action) {
        if (busy || ended) return;
        busy=true;
        const current=generation;
        const controls=[...document.querySelectorAll("input,select,button")];
        controls.forEach(control=>control.disabled=true);
        try { await action(()=>!ended&&generation===current); }
        catch(error) { if (!ended&&generation===current) say(error.message); }
        finally { busy=false; controls.forEach(control=>control.disabled=false); }
    }
    function renderStatus(status) {
        binding={accountId:status.accountId,sessionId:status.sessionId};
        if(status.satisfied===true) {
            show("resetRecovery");
            say("Identity verified. Choose your new password.");
            return;
        }
        el("factor").replaceChildren();
        for(const factor of status.factors||[]) {
            const option=document.createElement("option");
            option.value=factor.id;
            option.textContent="Authenticator "+(el("factor").options.length+1);
            el("factor").append(option);
        }
        if(!el("factor").options.length) {
            show(null);
            say("An existing authenticator is required. If you have lost every authenticator, contact account support. Email recovery cannot remove MFA.");
            return;
        }
        show("verifyFactor");
        say("Email verified. Confirm an existing authenticator.");
    }
    el("requestRecovery").onsubmit=event=>{
        event.preventDefault();
        void run(async live=>{
            email=el("email").value.trim();
            await api("request",{email});
            if(!live())return;
            show("verifyRecovery");
            say("If the account is eligible, a recovery code will be sent. Check your email.");
        });
    };
    el("verifyRecovery").onsubmit=event=>{
        event.preventDefault();
        void run(async live=>{
            const code=el("emailCode").value.trim();
            el("emailCode").value="";
            const status=await api("verify",{email,code});
            if(live())renderStatus(status);
        });
    };
    el("verifyFactor").onsubmit=event=>{
        event.preventDefault();
        void run(async live=>{
            const code=el("factorCode").value.trim();
            el("factorCode").value="";
            const status=await api("mfa",{...binding,factorId:el("factor").value,code});
            if(live())renderStatus(status);
        });
    };
    el("resetRecovery").onsubmit=event=>{
        event.preventDefault();
        void run(async live=>{
            const password=el("password").value, confirm=el("confirm").value;
            el("password").value=el("confirm").value="";
            if(password!==confirm||[...password].length<15||new TextEncoder().encode(password).length>72) {
                throw Error("Passwords must match, contain at least 15 characters and be at most 72 UTF-8 bytes.");
            }
            const result=await api("reset",{...binding,password});
            if(!live())return;
            if(result.passwordChanged===true && result.globalSignout===true && location.search==="?from=heimdall") {
                finish("Password changed. Sign in again.");
                location.replace("/heimdall?reset=complete");
                return;
            }
            if(result.passwordChanged!==true) {
                finish("Password change could not be confirmed. Older application sessions were retired. Try signing in with your new password or request another recovery code.");
            } else if(result.globalSignout!==true) {
                finish("Password changed. Older application sessions were retired, but provider global sign-out could not be confirmed. Sign in again and review account security.");
            } else {
                finish("Password changed. Older account sessions were retired. Sign in again in either application.");
            }
        });
    };
    el("cancel").onclick=()=>void run(async live=>{
        await api("cancel",{});
        if(live())finish("Recovery cancelled.");
    });
    window.addEventListener("pagehide",()=>finish("Recovery closed. Start again from sign-in."));
    window.addEventListener("pageshow",event=>{
        if(event.persisted)finish("Recovery closed. Start again from sign-in.");
    });
    void run(async live=>{
        const result=await api("status");
        if(!live())return;
        if(result.available===true){show("requestRecovery");say("Enter your verified account email.");}
        else finish("Self-service recovery is not enabled yet.");
    });
})();
