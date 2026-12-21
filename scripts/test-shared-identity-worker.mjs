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
let signInFailure = false, mismatchedUser = false, sessionUnavailable = false;
let recoveryEnabled=true, recoveryRegistered=false, recoveryConsumed=false, resetFailure=false;
const recoverySid="11111111-1111-4111-8111-111111111115";
const recoveryToken=aal=>"x."+Buffer.from(JSON.stringify({session_id:recoverySid,aal})).toString("base64url")+".x";
const recoveryPrimary=recoveryToken("aal1"),recoveryUpgraded=recoveryToken("aal2");
const recoveryCookie=t=>"__Host-botd_recovery_access="+encodeURIComponent(t);
const accountCookie = t => "__Host-botd_access="+encodeURIComponent(t)+"; __Host-botd_refresh=fixture-refresh";
globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const headers = new Headers(init.headers);
    const access = headers.get("Authorization");
    calls.push({ path:url.pathname, access });
    assert.equal(url.origin, env.SUPABASE_URL, "No external services may be called");
    if (url.pathname === "/rest/v1/rpc/academy_recovery_available") return Response.json(recoveryEnabled);
    if (url.pathname === "/auth/v1/recover") return Response.json({});
    if (url.pathname === "/auth/v1/verify") {
        assert.equal(JSON.parse(init.body).type,"recovery");
        return Response.json({access_token:recoveryPrimary,refresh_token:"fixture-recovery-refresh",user});
    }
    if (url.pathname === "/rest/v1/rpc/fenrir_register_recovery") {
        assert.equal(headers.get("apikey"),env.SUPABASE_SECRET_KEY);
        assert.deepEqual(JSON.parse(init.body),{p_user:user.id,p_session:recoverySid});
        recoveryRegistered=true;return Response.json(true);
    }
    if (url.pathname === "/rest/v1/rpc/academy_recovery_status") {
        if(!recoveryRegistered||recoveryConsumed||![recoveryPrimary,recoveryUpgraded].some(t=>access==="Bearer "+t))return Response.json({}, {status:403});
        return Response.json({required:true,satisfied:access==="Bearer "+recoveryUpgraded,factors:[{id:factor}]});
    }
    if (url.pathname === "/rest/v1/rpc/fenrir_begin_recovery_reset") {
        assert.equal(access,"Bearer "+recoveryUpgraded);
        recoveryConsumed=true;return Response.json(true);
    }
    if (url.pathname === "/auth/v1/user" && init.method==="PUT") {
        assert.equal(access,"Bearer "+recoveryUpgraded);
        assert.ok(recoveryConsumed);
        return resetFailure?Response.json({}, {status:400}):Response.json(user);
    }
    if (url.pathname === "/auth/v1/user") {
        if (sessionUnavailable) return Response.json({}, {status:503});
        if (mismatchedUser) return Response.json({...user,id:"22222222-2222-4222-8222-222222222222"});
        return Response.json({...user, factors:[{id:factor,factor_type:"totp",status:"verified",friendly_name:"Fixture"}]});
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type")==="refresh_token") {
        return Response.json({}, {status:401});
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type")==="password") {
        if (signInFailure) return Response.json({msg:"Invalid login credentials"}, {status:400});
        return Response.json({access_token:primary,refresh_token:"fixture-refresh",expires_in:3600,user});
    }
    if (url.pathname === "/rest/v1/rpc/fenrir_playbook_assurance") {
        assert.equal(headers.get("apikey"), env.SUPABASE_PUBLISHABLE_KEY);
        if (policyUnavailable) return Response.json({}, {status:503});
        return Response.json([recoveryPrimary,recoveryUpgraded].some(t=>access==="Bearer "+t)?{state:"denied"}:access==="Bearer "+upgraded ? verified : state);
    }
    if (url.pathname === "/auth/v1/factors/"+factor+"/challenge") return Response.json({id:challenge});
    if (url.pathname === "/auth/v1/factors/"+factor+"/verify") {
        assert.equal(JSON.parse(init.body).challenge_id,challenge);
        return verifySuccess
            ? Response.json({access_token:access==="Bearer "+recoveryPrimary?recoveryUpgraded:upgraded,refresh_token:"fixture-upgraded-refresh",expires_in:3600})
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
    passed=0;
    const endpoint="/api/auth/recovery/";
    const noOrigin=await request(endpoint+"request","POST",{email:user.email},"","");
    assert.equal(noOrigin.status,403);assert.equal(calls.length,0);count();
    recoveryEnabled=false;
    const disabled=await request(endpoint+"request","POST",{email:user.email},"");
    assert.equal(disabled.status,503);assert.ok(!calls.some(c=>c.path==="/auth/v1/recover"));count();
    recoveryEnabled=true;
    const start=await request(endpoint+"request","POST",{email:user.email},"");
    assert.equal(start.status,200);count();
    const email=await request(endpoint+"verify","POST",{email:user.email,code:"12345678"},accountCookie(upgraded));
    assert.equal(email.status,200);
    const emailData=await email.json();
    assert.equal(emailData.satisfied,false);assert.equal(emailData.sessionId,recoverySid);
    assert.ok(!JSON.stringify(emailData).includes(recoveryPrimary));
    assert.match(email.headers.get("Set-Cookie"),/__Host-botd_recovery_access=.*HttpOnly/);
    assert.ok(!email.headers.get("Set-Cookie").includes("__Host-botd_access="));count();
    const onlyRecovery=await request("/api/account","GET",undefined,recoveryCookie(recoveryPrimary));
    assert.equal((await onlyRecovery.json()).authenticated,false);count();
    const adopted=await request("/api/account","GET",undefined,accountCookie(recoveryPrimary));
    assert.equal((await adopted.json()).authenticated,false);count();
    const recoveryBinding={accountId:user.id,sessionId:recoverySid};
    const premature=await request(endpoint+"reset","POST",{...recoveryBinding,password:"fixture long password"},recoveryCookie(recoveryPrimary));
    assert.equal(premature.status,403);assert.ok(!calls.some(c=>c.path.includes("begin_recovery")));count();
    const stale=await request(endpoint+"mfa","POST",{...recoveryBinding,sessionId:sid,factorId:factor,code:"123456"},recoveryCookie(recoveryPrimary));
    assert.equal(stale.status,401);count();
    const second=await request(endpoint+"mfa","POST",{...recoveryBinding,factorId:factor,code:"123456"},recoveryCookie(recoveryPrimary));
    assert.equal(second.status,200);assert.equal((await second.json()).satisfied,true);count();
    const reset=await request(endpoint+"reset","POST",{...recoveryBinding,password:"fixture long password"},recoveryCookie(recoveryUpgraded));
    assert.equal(reset.status,200);assert.equal((await reset.json()).passwordChanged,true);
    assert.match(reset.headers.get("Set-Cookie"),/__Host-botd_recovery_access=;.*Max-Age=0/);
    assert.ok(!reset.headers.get("Set-Cookie").includes("__Host-botd_access="));count();
    const replay=await request(endpoint+"reset","POST",{...recoveryBinding,password:"fixture long password"},recoveryCookie(recoveryUpgraded));
    assert.equal(replay.status,403);count();
    const cancel=await request(endpoint+"cancel","POST",{},accountCookie(upgraded)+"; "+recoveryCookie(recoveryPrimary));
    assert.equal(cancel.status,200);assert.ok(!cancel.headers.get("Set-Cookie").includes("__Host-botd_access="));count();
    console.log(passed+" shared recovery Worker boundary checks passed.");
    passed=0;
    const door="/api/bifrost/front-door";
    const doorEnv={...env,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"1"};
    const credentials={email:user.email,password:"fixture-password"};
    for(const settings of [env,{...doorEnv,FENRIR_SHARED_AUTH_REVIEW:"0"},{...doorEnv,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"}]){
        const status=await request(door,"GET",undefined,"",env.APP_URL,settings);
        assert.deepEqual(await status.json(),{ok:true,state:"disabled"});
        assert.equal((await request(door,"POST",credentials,"",env.APP_URL,settings)).status,404);
        assert.equal(calls.length,0);count();
    }
    const production={...env,ENVIRONMENT:"production",APP_URL:"https://app.botdhockey.com",SUPABASE_URL:"https://stcobnlzdbkoakgvfaez.supabase.co",FENRIR_SHARED_AUTH_REVIEW:"0",FENRIR_BIFROST_FRONT_DOOR_REVIEW:"1"};
    assert.equal((await request(door,"GET",undefined,"",production.APP_URL,production)).status,404);
    assert.equal((await request(door,"POST",credentials,"",production.APP_URL,production)).status,404);
    assert.equal(calls.length,0);count();
    for(const origin of ["","https://academy.botdhockey.com","https://untrusted.invalid"]){
        assert.equal((await request(door,"POST",credentials,"",origin,doorEnv)).status,403);
        assert.equal(calls.length,0);count();
    }
    for(const cookie of [accountCookie(primary),accountCookie(upgraded),recoveryCookie(recoveryPrimary),"__Host-botd_recovery="+user.id]){
        const response=await request(door,"POST",credentials,cookie,env.APP_URL,doorEnv);
        assert.equal(response.status,409);assert.equal(calls.length,0);
        assert.ok(!response.headers.has("Set-Cookie"));count();
    }
    const signedOut=await request(door,"GET",undefined,"",env.APP_URL,doorEnv);
    assert.deepEqual(await signedOut.json(),{ok:true,state:"signed-out"});assert.equal(calls.length,0);
    assert.match(signedOut.headers.get("Cache-Control"),/no-store/);count();
    for(const [cookie,expected] of [[accountCookie(primary),"mfa-pending"],[accountCookie(upgraded),"verified"],
        [recoveryCookie(recoveryPrimary),"recovery"],[accountCookie(recoveryPrimary),"denied"]]){
        const result=await request(door,"GET",undefined,cookie,env.APP_URL,doorEnv);
        assert.deepEqual(await result.json(),{ok:true,state:expected});
        assert.ok(!calls.some(c=>/entitlements|subscriptions|billing_customers/.test(c.path)));count();
    }
    state={state:"denied"};
    const forbidden=await request(door,"POST",credentials,"",env.APP_URL,doorEnv);
    assert.equal(forbidden.status,403);assert.ok(!forbidden.headers.has("Set-Cookie"));count();
    state=pending;
    const entered=await request(door,"POST",credentials,"",env.APP_URL,doorEnv);
    assert.equal(entered.status,200);assert.deepEqual(Object.keys(await entered.json()).sort(),["message","mfaPending","ok"]);
    assert.match(entered.headers.get("Set-Cookie"),/Secure; HttpOnly; SameSite=Lax/);
    assert.doesNotMatch(entered.headers.get("Set-Cookie"),/Domain=/i);
    assert.equal(calls.filter(c=>c.path==="/auth/v1/token").length,1);
    assert.ok(!calls.some(c=>/entitlements|subscriptions|billing_customers/.test(c.path)));count();
    policyUnavailable=true;
    const stopped=await request(door,"POST",credentials,"",env.APP_URL,doorEnv);
    assert.equal(stopped.status,503);assert.ok(!stopped.headers.has("Set-Cookie"));count();
    const noStatus=await request(door,"GET",undefined,accountCookie(primary),env.APP_URL,doorEnv);
    assert.equal(noStatus.status,503);count();
    policyUnavailable=false;
    const formPost=await request(door,"POST",undefined,"",env.APP_URL,doorEnv);
    assert.equal(formPost.status,415);assert.equal(calls.length,0);count();
    signInFailure=true;
    const badPassword=await request(door,"POST",credentials,"",env.APP_URL,doorEnv);
    assert.equal(badPassword.status,401);assert.ok(!badPassword.headers.has("Set-Cookie"));count();
    signInFailure=false;
    mismatchedUser=true;
    const wrongUser=await request(door,"POST",credentials,"",env.APP_URL,doorEnv);
    assert.equal(wrongUser.status,401);assert.ok(!wrongUser.headers.has("Set-Cookie"));count();
    mismatchedUser=false;
    sessionUnavailable=true;
    const unknown=await request(door,"GET",undefined,accountCookie(primary),env.APP_URL,doorEnv);
    assert.deepEqual(await unknown.json(),{ok:true,state:"session-unavailable"});
    assert.ok(!unknown.headers.has("Set-Cookie"));count();
    sessionUnavailable=false;
    state={state:"verified",required:false,protected:false,aal2:false,fresh:true,enrollment_allowed:true};
    const ordinary=await request(door,"POST",{...credentials,role:"admin"},"",env.APP_URL,doorEnv);
    assert.equal(ordinary.status,200);assert.equal((await ordinary.json()).mfaPending,false);
    assert.ok(!calls.some(c=>/entitlements|subscriptions|billing_customers/.test(c.path)));count();
    const ordinaryStatus=await request(door,"GET",undefined,accountCookie(primary),env.APP_URL,doorEnv);
    assert.deepEqual(await ordinaryStatus.json(),{ok:true,state:"verified"});count();
    state=pending;
    console.log(passed+" Bifröst front-door Worker boundary checks passed.");

} finally {
    globalThis.fetch=originalFetch;
    fs.rmSync(temporary,{force:true});
}
