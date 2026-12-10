// Copyright © 2026 FENRIR LLC. All rights reserved.
// Offline Worker integration fixtures. No real credentials or network calls.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temporary = path.join(root, "src", ".mfa-review-" + process.pid + ".mjs");
const source = fs.readFileSync(path.join(root, "src/worker.js"), "utf8")
    .replace(/^import APP_HTML from .*?;\s*/, 'const APP_HTML = "<body>__BOTD_ACCOUNT_ID__</body>";\n');
fs.writeFileSync(temporary, source);
const originalFetch = globalThis.fetch;
const user = { id:"11111111-1111-4111-8111-111111111111", email:"fixture@example.invalid" };
const sid = "11111111-1111-4111-8111-111111111112";
const factor = "11111111-1111-4111-8111-111111111113";
const challenge = "11111111-1111-4111-8111-111111111114";
const token = aal => "x." + Buffer.from(JSON.stringify({ session_id:sid, aal })).toString("base64url") + ".x";
const primary = token("aal1"), upgraded = token("aal2");
const env = {
    ENVIRONMENT:"staging",
    APP_URL:"https://staging.botdhockey.com",
    SUPABASE_URL:"https://dolbsnodupgppvwnnlgd.supabase.co",
    SUPABASE_PUBLISHABLE_KEY:"sb_publishable_"+"p".repeat(40),
    SUPABASE_SECRET_KEY:"sb_secret_"+"s".repeat(40),
    STRIPE_SECRET_KEY:"sk_test_"+"s".repeat(40),
    STRIPE_WEBHOOK_SECRET:"whsec_"+"w".repeat(40),
    STRIPE_PRICE_MONTHLY:"price_"+"m".repeat(24),
    STRIPE_PRICE_ANNUAL:"price_"+"a".repeat(24),
    FENRIR_SHARED_AUTH_REVIEW:"1",
};
const pending = {state:"mfa_pending",required:true,protected:true,aal2:false,fresh:true,enrollment_allowed:false};
const verified = {...pending,state:"verified",aal2:true};
let state = pending, policyUnavailable = false, calls = [], verifySuccess = true;
const accountCookie = t => "__Host-botd_access="+encodeURIComponent(t)+"; __Host-botd_refresh=fixture-refresh";
globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const headers = new Headers(init.headers);
    const access = headers.get("Authorization");
    calls.push({ path:url.pathname, access });
    assert.equal(url.origin, env.SUPABASE_URL, "No external services may be called");
    if (url.pathname === "/auth/v1/user") {
        return Response.json({...user, factors:[{id:factor,factor_type:"totp",status:"verified",friendly_name:"Fixture"}]});
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type")==="password") {
        return Response.json({access_token:primary,refresh_token:"fixture-refresh",expires_in:3600,user});
    }
    if (url.pathname === "/rest/v1/rpc/fenrir_playbook_assurance") {
        assert.equal(headers.get("apikey"), env.SUPABASE_PUBLISHABLE_KEY);
        if (policyUnavailable) return Response.json({}, {status:503});
        return Response.json(access==="Bearer "+upgraded ? verified : state);
    }
    if (url.pathname === "/auth/v1/factors/"+factor+"/challenge") return Response.json({id:challenge});
    if (url.pathname === "/auth/v1/factors/"+factor+"/verify") {
        assert.equal(JSON.parse(init.body).challenge_id,challenge);
        return verifySuccess
            ? Response.json({access_token:upgraded,refresh_token:"fixture-upgraded-refresh",expires_in:3600})
            : Response.json({message:"Invalid code"},{status:400});
    }
    if (url.pathname === "/auth/v1/logout") return new Response(null,{status:204});
    if (url.pathname === "/rest/v1/entitlements") return Response.json([{entitlement:"coach_pro",active:true,expires_at:null}]);
    if (url.pathname === "/rest/v1/subscriptions" || url.pathname === "/rest/v1/billing_customers") return Response.json([]);
    throw Error("Unexpected fixture request: "+url.pathname);
};

try {
    const {default:worker} = await import(pathToFileURL(temporary).href);
    let passed = 0;
    async function request(route, method="GET", body, cookie=accountCookie(primary), origin=env.APP_URL, settings=env) {
        calls = [];
        const headers = new Headers({Cookie:cookie});
        if (origin) headers.set("Origin",origin);
        if (body!==undefined) headers.set("Content-Type","application/json");
        return worker.fetch(new Request(settings.APP_URL+route,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),settings,{});
    }
    function count() { passed++; }
    async function reject(route,method="GET",body) {
        const response=await request(route,method,body);
        assert.equal(response.status,403,route);
        assert.equal((await response.json()).error,"mfa_required");
        assert.ok(!calls.some(c=>/\/rest\/v1\/(?!rpc\/fenrir_)/.test(c.path)),"Pending session reached application data");
        count();
    }
    const login=await request("/api/auth/signin","POST",{email:user.email,password:"fixture-password"}, "");
    assert.equal(login.status,200);
    assert.equal((await login.json()).mfaPending,true);
    count();
    for (const route of ["/api/account","/api/auth/session"]) {
        const response=await request(route);
        const data=await response.json();
        assert.equal(data.authenticated,false);
        assert.equal(data.mfaPending,true);
        assert.ok(!("entitlement" in data) && !("subscriptions" in data));
        count();
    }
    await reject("/api/cloud/playbooks");
    await reject("/api/devices","POST",{action:"status",account:user.id});
    await reject("/api/checkout","POST",{plan:"monthly"});
    await reject("/api/checkout/status?session_id=cs_test_fixture");
    await reject("/api/billing/portal","POST",{});
    const editor=await request("/protected/app.html");
    assert.equal(editor.status,303);
    assert.match(editor.headers.get("Location"),/next=app/);
    count();
    const info=await request("/api/auth/mfa/status");
    const status=await info.json();
    assert.equal(status.state,"mfa_pending");
    assert.equal(status.accountId,user.id);
    assert.equal(status.sessionId,sid);
    assert.equal(status.factors.length,1);
    assert.equal(status.canEnroll,false);
    assert.match(info.headers.get("Cache-Control"),/no-store/);
    count();
    const binding={accountId:user.id,sessionId:sid};
    const foreign=await request("/api/auth/mfa/verify","POST",{...binding,sessionId:factor,factorId:factor,code:"123456"});
    assert.equal(foreign.status,409);
    assert.ok(!calls.some(c=>c.path.includes("/challenge")));
    count();
    const cross=await request("/api/auth/mfa/verify","POST",{...binding,factorId:factor,code:"123456"},accountCookie(primary),"https://academy.botdhockey.com");
    assert.equal(cross.status,403);
    assert.equal(calls.length,0);
    count();
    const missingOrigin=await request("/api/auth/mfa/enroll","POST",binding,accountCookie(primary),"");
    assert.equal(missingOrigin.status,403);
    count();
    const enroll=await request("/api/auth/mfa/enroll","POST",binding);
    assert.equal(enroll.status,403);
    count();
    verifySuccess=false;
    const badCode=await request("/api/auth/mfa/verify","POST",{...binding,factorId:factor,code:"000000"});
    assert.equal(badCode.status,400);
    assert.ok(!badCode.headers.has("Set-Cookie"));
    count();
    verifySuccess=true;
    const good=await request("/api/auth/mfa/verify","POST",{...binding,factorId:factor,code:"123456"});
    assert.equal(good.status,200);
    const goodBody=await good.text();
    assert.ok(!goodBody.includes(upgraded)&&!goodBody.includes("fixture-upgraded-refresh"));
    assert.match(good.headers.get("Set-Cookie"),/HttpOnly/i);
    assert.match(good.headers.get("Set-Cookie"),/Secure/i);
    assert.match(good.headers.get("Set-Cookie"),/SameSite=Lax/i);
    count();
    const account=await request("/api/account","GET",undefined,accountCookie(upgraded));
    const data=await account.json();
    assert.equal(account.status,200);
    assert.equal(data.authenticated,true);
    assert.equal(data.entitlement.active,true);
    assert.equal(data.mfaEnabled,true);
    count();
    policyUnavailable=true;
    const outage=await request("/api/cloud/playbooks");
    assert.equal(outage.status,503);
    count();
    policyUnavailable=false;
    const recovery=await request("/api/auth/password","POST",{password:"fixture-password"});
    assert.equal(recovery.status,403);
    assert.equal((await recovery.json()).error,"recovery_review_pending");
    count();
    const off=await request("/api/auth/mfa/status","GET",undefined,accountCookie(primary),env.APP_URL,{...env,FENRIR_SHARED_AUTH_REVIEW:"0"});
    assert.equal(off.status,404);
    count();
    const logout=await request("/api/auth/signout","POST",{});
    assert.equal(logout.status,200);
    assert.ok(!calls.some(c=>c.path.includes("botd_device_session")));
    count();
    const html=fs.readFileSync(path.join(root,"public/index.html"),"utf8");
    new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
    for(const id of ["securityButton","mfaDialog","mfaFactor","mfaCode","mfaSetup","mfaSecret","mfaEnroll","mfaVerify","mfaSignout"]) assert.ok(html.includes('id="'+id+'"'));
    count();
    console.log(passed+" Worker and interface integration checks passed.");
} finally {
    globalThis.fetch=originalFetch;
    fs.rmSync(temporary,{force:true});
}
