// Copyright © 2026 FENRIR LLC. All rights reserved.
// Synthetic requests to the actual Worker and browser adapter; no remote calls.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";
import { attachSessionCheck, attachSaikujo, attachFamilyReview } from "../public/command-center.js";

const source = new URL("../src/worker.js", import.meta.url);
const fixtureModule = new URL("../src/.heimdall-test-" + process.pid + ".mjs", import.meta.url);
await fs.writeFile(fixtureModule, (await fs.readFile(source, "utf8"))
  .replace(/^import APP_HTML from .*?;\s*/, 'const APP_HTML = "<body>synthetic</body>";\n'));
const { default: worker } = await import(fixtureModule.href);
await fs.unlink(fixtureModule);

const app = "https://staging.botdhockey.com";
const database = "https://dolbsnodupgppvwnnlgd.supabase.co";
const user = { id: "12345678-1234-4234-8234-123456789abc", email: "fixture@example.invalid" };
const good = { state: "verified", required: false, protected: false, aal2: false, fresh: true, enrollment_allowed: true };
const pending = { ...good, state: "mfa_pending", required: true, protected: true, enrollment_allowed: false };
const access = "__Host-botd_access=fixture-access";
const refresh = "__Host-botd_refresh=fixture-refresh";
const env = {
  ENVIRONMENT: "staging", APP_URL: app, SUPABASE_URL: database,
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture_only_not_real",
  FENRIR_SHARED_AUTH_REVIEW: "1", FENRIR_BIFROST_FRONT_DOOR_REVIEW: "1", FENRIR_SIGNUP_REVIEW: "1",
  ASSETS: { fetch() { throw Error("Heimdall pages must not be public assets"); } }
};
const route = (path, { method="GET", cookie="", config=env, headers={}, body } = {}) =>
  worker.fetch(new Request(config.APP_URL + path, {
    method, headers:{ ...(cookie ? { Cookie:cookie } : {}), ...headers }, body
  }), config, {});

/** Replace network for one serial test. Unexpected calls fail, never fall back. */
async function withProvider(callback, options={}) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init={}) => {
    const u = new URL(url); assert.equal(u.origin, database);
    calls.push(u.pathname + u.search);
    if (u.pathname === "/auth/v1/token" && u.search.includes("grant_type=")) {
      return Response.json({ user, access_token: "fixture-rotated-access", refresh_token: "fixture-rotated-refresh", expires_in: 3600 });
    }
    if (u.pathname === "/auth/v1/signup" && options.signup) return options.signup(init);
    if (u.pathname === "/auth/v1/user") {
      return options.invalid ? Response.json({}, {status:401}) : Response.json(user);
    }
    if (u.pathname === "/rest/v1/rpc/fenrir_playbook_assurance") {
      return options.unavailable ? Response.json({}, {status:503}) : Response.json(options.assurance ?? good);
    }
    if (u.pathname === "/rest/v1/rpc/academy_family_list_profiles" && options.roster) return options.roster(init);
    if (u.pathname === "/rest/v1/rpc/yggdrasil_enroll_pilot" && options.enroll) return options.enroll(init);
    if (u.pathname === "/rest/v1/rpc/academy_account_session_valid" && options.academy) return options.academy(init);
    if (u.pathname === "/rest/v1/rpc/yggdrasil_adult_identity" && options.registry) return options.registry(init);
    if (u.pathname === "/rest/v1/rpc/yggdrasil_my_profile" && options.profile) return options.profile(init);
    if (u.pathname === "/auth/v1/logout") return new Response(null, {status:204});
    throw Error("Unexpected fixture request: " + u.pathname);
  };
  try { await callback(calls); } finally { globalThis.fetch = original; }
}

test("both feature flags required; production pages and encoded aliases cannot enter", async () => {
  const production = { ...env, ENVIRONMENT:"production", APP_URL:"https://app.botdhockey.com",
    SUPABASE_URL:"https://stcobnlzdbkoakgvfaez.supabase.co", FENRIR_SHARED_AUTH_REVIEW:"0" };
  for (const config of [production, {...env,FENRIR_SHARED_AUTH_REVIEW:"0"}, {...env,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"}]) {
    for (const path of ["/heimdall","/heimdall.html","/heimdall/","/saikujo","/saikujo.html","/saik%75jo.html","//saikujo/"]) {
      assert.equal((await route(path,{config})).status,404,path);
    }
  }
});

test("gate is public only in review, no-store, credential inputs disabled until fresh status", async () => {
  const r=await route("/heimdall");
  assert.equal(r.status,200); assert.match(r.headers.get("Cache-Control"),/no-store/);
  const html=await r.text(); assert.match(html,/Heimdall/);
  assert.match(html,/id="enter-saikujo"[^>]+hidden/);
  for (const [input] of html.matchAll(/<input\b[^>]+>/g)) {
    assert.match(input,/disabled/); assert.doesNotMatch(input,/\sname=/);
  }
  assert.equal((await route("/heimdall",{method:"POST"})).status,405);
});

test("signed-out, ordinary-recovery and shared-recovery requests cannot access workshop", async () => {
  await withProvider(async calls => {
    for (const cookie of ["", "__Host-botd_recovery=fixture", access+"; __Host-botd_recovery_access=fixture"]) {
      for (const path of ["/saikujo","/saikujo.html","/saik%75jo/"]) {
        for (const method of ["GET","HEAD"]) {
          const r=await route(path,{cookie,method});
          assert.equal(r.status,303); assert.equal(r.headers.get("Location"),"/heimdall");
          assert.match(r.headers.get("Cache-Control"),/no-store/);
          assert.equal(await r.text(),"");
        }
      }
    }
    assert.equal(calls.length,0);
  });
});

test("verified session enters on GET and HEAD; no user data, role or entitlement is rendered", async () => {
  await withProvider(async calls => {
    const r=await route("/saikujo",{cookie:access});
    assert.equal(r.status,200); assert.match(r.headers.get("Cache-Control"),/no-store/);
    const html=await r.text(); assert.match(html,/Welcome to your Saikujō/);
    assert.match(html,/A separate sign-in is still required/);
    for (const secret of [user.id,user.email,"fixture-access"]) assert.ok(!html.includes(secret));
    const head=await route("/saikujo.html",{cookie:access,method:"HEAD"});
    assert.equal(head.status,200); assert.equal(await head.text(),"");
    assert.equal(calls.filter(c=>c.includes("fenrir_playbook_assurance")).length,2);
    assert.equal((await route("/saikujo",{cookie:access,method:"POST"})).status,405);
  });
});

test("MFA pending, denied, unavailable and malformed policy all fail closed", async () => {
  for (const options of [{assurance:pending},{assurance:{state:"denied"}},{unavailable:true},{assurance:{state:"verified"}}]) {
    await withProvider(async () => {
      const r=await route("/saikujo",{cookie:access});
      assert.ok([303,503].includes(r.status),String(r.status));
      assert.doesNotMatch(await r.text(),/Welcome to your Saikujō/);
    },options);
  }
});

test("invalid access cookie cannot enter; refresh retains both rotated secure cookies", async () => {
  await withProvider(async () => {
    const expired=await route("/saikujo",{cookie:access});
    assert.equal(expired.status,303);
    const rotated=await route("/saikujo",{cookie:refresh});
    assert.equal(rotated.status,200);
    const cookies=rotated.headers.getSetCookie();
    assert.equal(cookies.length,2);
    for (const c of cookies) {
      assert.match(c,/fixture-rotated-/); assert.match(c,/Secure; HttpOnly; SameSite=Lax/);
    }
  }, {invalid:true});
});

test("pending refresh returns rotated cookies but never the workshop", async () => {
  await withProvider(async () => {
    const r=await route("/saikujo",{cookie:refresh});
    assert.equal(r.status,303); assert.equal(r.headers.getSetCookie().length,2);
    assert.equal(r.headers.get("Location"),"/heimdall");
  }, {assurance:pending});
});

test("actual login adapter rejects missing or foreign Origin and existing credentials", async () => {
  await withProvider(async calls => {
    const data={method:"POST",body:JSON.stringify({email:"fixture@example.invalid",password:"fixture-not-a-real-password"})};
    for (const origin of ["", "https://academy.botdhockey.com"]) {
      const headers={"Content-Type":"application/json",...(origin?{Origin:origin}:{})};
      assert.equal((await route("/api/bifrost/front-door",{...data,headers})).status,403);
    }
    assert.equal((await route("/api/bifrost/front-door",{...data,headers:{"Content-Type":"application/json",Origin:app},cookie:access})).status,409);
    assert.equal(calls.length,0);
  });
});

test("synthetic login then fresh provider status and actual protected navigation", async () => {
  await withProvider(async calls => {
    const r=await route("/api/bifrost/front-door",{method:"POST",headers:{Origin:app,"Content-Type":"application/json"},
      body:JSON.stringify({email:"fixture@example.invalid",password:"fixture-not-a-real-password"})});
    assert.equal(r.status,200);
    const cookie=r.headers.getSetCookie().slice(0,2).map(c=>c.split(";")[0]).join("; ");
    const status=await route("/api/bifrost/front-door",{cookie});
    assert.deepEqual(await status.json(),{ok:true,state:"verified"});
    assert.equal((await route("/saikujo",{cookie})).status,200);
    assert.equal(calls.filter(c=>c.includes("fenrir_playbook_assurance")).length,3);
  });
});

function ui(ids, attach, fetcher) {
  const events={}, elements={}, destinations=[];
  for (const id of ids) elements[id]={value:"",dataset:{},addEventListener(n,fn){events[id+":"+n]=fn;}};
  const doc={getElementById:id=>elements[id],addEventListener(n,fn){events[n]=fn;}};
  const win={addEventListener(n,fn){events[n]=fn;},location:{replace:p=>destinations.push(p)}};
  attach(doc,fetcher,win);
  return {events,elements,destinations};
}
const gateIds=["check-session","session-status","session-label","front-door-form","front-door-email",
  "front-door-password","front-door-submit","front-door-error","front-door-continue","enter-saikujo"];
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test("Heimdall automatically checks and enters only on exact verified status", async () => {
  for (const state of ["verified","signed-out","denied","mfa-pending","recovery","disabled","session-unavailable","unknown"]) {
    let calls=0;
    const a=ui(gateIds,attachSessionCheck,async ()=>{calls++;return Response.json({ok:true,state});});
    await settle();
    assert.equal(calls,1); assert.deepEqual(a.destinations,state==="verified"?["/saikujo"]:[]);
    assert.equal(a.elements["enter-saikujo"].hidden,state!=="verified");
  }
});

test("stale status after pagehide never triggers entry", async () => {
  let resolve;
  const a=ui(gateIds,attachSessionCheck,()=>new Promise(r=>{resolve=r;}));
  a.events.pagehide();
  resolve(Response.json({ok:true,state:"verified"})); await settle();
  assert.deepEqual(a.destinations,[]);
  assert.equal(a.elements["enter-saikujo"].hidden,true);
});

test("sign-out uses existing endpoint, navigates only after success; BFCache rechecks", async () => {
  for (const success of [true,false]) {
    const a=ui(["saikujo-signout","saikujo-status"],attachSaikujo,async(url,opts)=>{
      assert.equal(url,"/api/auth/signout"); assert.equal(opts.method,"POST"); assert.equal(opts.credentials,"same-origin");
      return Response.json({ok:success},{status:success?200:503});
    });
    await a.events["saikujo-signout:click"]();
    assert.deepEqual(a.destinations,success?["/heimdall"]:[]);
    if (!success) assert.match(a.elements["saikujo-status"].textContent,/could not be confirmed/);
    a.events.pageshow({persisted:true}); assert.equal(a.destinations.at(-1),"/saikujo");
  }
});

test("registration and confirmation reject disabled, foreign and conflicting contexts", async () => {
  await withProvider(async calls => {
    const headers = {Origin:app,"Content-Type":"application/json"};
    const post = {method:"POST",headers,body:"{}"};
    for (const path of ["/api/bifrost/register","/api/bifrost/confirm"]) {
      assert.equal((await route(path,{...post,config:{...env,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"}})).status,404);
      assert.equal((await route(path,{...post,headers:{...headers,Origin:"https://example.invalid"}})).status,403);
      for (const cookie of [access,refresh,"__Host-botd_recovery_access=fixture"]) {
        assert.equal((await route(path,{...post,cookie})).status,409);
      }
    }
    for (const body of [{email:user.email,password:"dummy-enrollment-only",acceptTerms:false},
      {email:user.email,password:"short-fixture",acceptTerms:true}]) {
      assert.equal((await route("/api/bifrost/register",{...post,body:JSON.stringify(body)})).status,400);
    }
    assert.deepEqual(calls,[]);
  });
});

test("gate always chooses the workshop, even when a return URL is supplied", async () => {
  const r=await route("/heimdall?next=https://example.invalid");
  const html=await r.text();
  assert.match(html,/href="\/saikujo"/);
  assert.doesNotMatch(html,/example\.invalid/);
  assert.equal((await route("/heimdall/register",{config:{...env,FENRIR_SHARED_AUTH_REVIEW:"0"}})).status,404);
});

const profileConfig = {...env, FENRIR_ADULT_IDENTITY_REVIEW:"1", FENRIR_PRIVATE_PROFILE_REVIEW:"1"};
const profilePath = "/api/bifrost/profile";
const fields = {name:"River", position:"forward", shoots:"left", version:"a".repeat(64)};
const edit = {method:"POST", headers:{Origin:app,"Content-Type":"application/json"},
  cookie:access, config:profileConfig, body:JSON.stringify(fields)};

test("profile is disabled by default and rejects foreign, unbound or overposted edits before RPC", async () => {
  await withProvider(async calls => {
    for (const flag of Object.keys(profileConfig).filter(key=>key.startsWith("FENRIR_") && key !== "FENRIR_SIGNUP_REVIEW")) {
      assert.equal((await route(profilePath,{...edit,config:{...profileConfig,[flag]:"0"}})).status,404);
    }
    assert.equal((await route(profilePath,{...edit,headers:{Origin:"https://example.invalid"}})).status,403);
    assert.equal((await route(profilePath,{...edit,headers:{Origin:app}})).status,415);
    for (const patch of [{actor:user.id},{role:"guardian"},{version:""},{position:"admin"},
      {shoots:"both"},{name:" "},{name:"a".repeat(49)},{name:"<test>"},{name:"A\u202eB"}]) {
      assert.equal((await route(profilePath,{...edit,body:JSON.stringify({...fields,...patch})})).status,400);
    }
    assert.deepEqual(calls,[]);
  });
});

test("private profile read and edit forward only scoped fields and suppress identifiers", async () => {
  const sent = [];
  await withProvider(async () => {
    for (const opts of [{config:profileConfig,cookie:access},edit]) {
      const response=await route(profilePath,opts);
      assert.equal(response.status,200);
      assert.match(response.headers.get("Cache-Control"),/no-store/);
      assert.deepEqual(await response.json(),{ok:true,...fields});
    }
    assert.deepEqual(sent,[{p_version:null,p_name:null,p_position:null,p_shoots:null},
      {p_version:fields.version,p_name:"River",p_position:"forward",p_shoots:"left"}]);
  },{profile:init=>{
    sent.push(JSON.parse(init.body));
    return Response.json({...fields,person_id:user.id,email:user.email});
  }});
});

test("profile rejects pending MFA and reports stale edits without exposing data", async () => {
  await withProvider(async () => assert.equal((await route(profilePath,edit)).status,403),{assurance:pending});
  await withProvider(async () => {
    const response=await route(profilePath,edit);
    assert.equal(response.status,409);
    assert.deepEqual(await response.json(),{ok:false});
  },{profile:()=>Response.json({state:"conflict",...fields})});
});

test("clean staging homepage opens Heimdall and keeps the Playbook account controls", async () => {
  const shell = await fs.readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const ASSETS = {fetch(req) {
    assert.equal(new URL(req.url).pathname, "/index.html");
    return new Response(req.method === "HEAD" ? null : shell, {headers:{"Content-Type":"text/html"}});
  }};
  for (const path of ["/", "/index.html"]) {
    const config = {...env,ASSETS};
    const response = await route(path,{config});
    assert.equal(response.status,200);
    assert.match(response.headers.get("cache-control"),/no-store/);
    const html = await response.text();
    assert.equal(html.split('id="workshop-entry"').length,2);
    assert.match(html,/href="\/heimdall">Sign in</);
    assert.match(html,/href="\/heimdall\/register">Create an adult account</);
    assert.match(html,/href="\/heimdall">Open my Saikujō</);
    for (const id of ["signinForm","signupForm","mfaDialog","recoveryView"]) assert.ok(html.includes('id="'+id+'"'),id);
    assert.equal(html.slice(html.indexOf("<script")),shell.slice(shell.indexOf("<script")));
    assert.equal(await (await route(path,{config,method:"HEAD"})).text(),"");
  }
});

test("gate-off, production, MFA, billing, recovery and signup callbacks preserve the legacy page", async () => {
  const shell=await fs.readFile(new URL("../public/index.html", import.meta.url),"utf8");
  const ASSETS={fetch:()=>new Response(shell)};
  const baseline=await (await route("/",{config:{...env,ASSETS,FENRIR_SHARED_AUTH_REVIEW:"0"}})).text();
  assert.ok(!baseline.includes("workshop-entry"));
  assert.equal(await (await route("/",{config:{...env,ASSETS,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"}})).text(),baseline);
  for (const query of ["from=heimdall","mode=recovery","plan=monthly","action=signup","auth=confirmed","return=https://example.invalid"]) {
    assert.equal(await (await route("/?"+query,{config:{...env,ASSETS}})).text(),baseline);
  }
  const production={...env,ASSETS,ENVIRONMENT:"production",APP_URL:"https://app.botdhockey.com",
    SUPABASE_URL:"https://stcobnlzdbkoakgvfaez.supabase.co",FENRIR_SHARED_AUTH_REVIEW:"0"};
  assert.equal(await (await route("/",{config:production})).text(),shell);
});

const signupPost = {
  method: "POST", headers: { Origin: app, "Content-Type": "application/json" },
  body: JSON.stringify({email:user.email, password:"fixture-password-only", acceptTerms:true})
};

test("staging signup requires three explicit switches and never uses legacy signup", async () => {
  for (const shared of ["0","1"]) for (const door of ["0","1"]) {
    for (const signup of [undefined,"0","1","true",1]) {
      const config = { ...env, FENRIR_SHARED_AUTH_REVIEW:shared,
        FENRIR_BIFROST_FRONT_DOOR_REVIEW:door, FENRIR_SIGNUP_REVIEW:signup };
      const open = shared === "1" && door === "1" && signup === "1";
      await withProvider(async calls => {
        for (const path of ["/api/auth/signup","/api/auth/signup/","/api/auth/resend"]) {
          const response = await route(path,{...signupPost,config});
          assert.equal(response.status,403);
          assert.equal((await response.json()).error,"registration_closed");
          assert.equal(response.headers.get("set-cookie"),null);
        }
        for (const path of ["/heimdall/register","/heimdall/%72egister/"]) {
          assert.equal((await route(path,{config})).status,open ? 200 : 404);
          assert.equal((await route(path,{config,method:"HEAD"})).status,open ? 200 : 404);
        }
        const page = await (await route("/heimdall",{config})).text();
        assert.equal(page.includes('href="/heimdall/register"'),open);
        if (!open) {
          for (const path of ["/api/bifrost/register","/api/bifrost/confirm"]) {
            assert.equal((await route(path,{...signupPost,config})).status,404);
          }
          for (const type of ["signup","invite"]) {
            const r = await route("/auth/confirm?token_hash=fixture&type="+type,{config});
            assert.match(r.headers.get("location"),/auth_error=invalid_link/);
          }
        }
        assert.deepEqual(calls,[]);
        if (open) {
          assert.equal((await route("/api/bifrost/register",{...signupPost,config})).status,200);
          assert.deepEqual(calls.map(c=>c.split("?")[0]),["/auth/v1/signup"]);
        }
      },{signup:()=>Response.json({id:user.id})});
    }
  }
});

test("closing signup preserves recovery, sign-in and MFA checks during fallback", async () => {
  for (const door of ["0","1"]) {
    const config={...env,FENRIR_SIGNUP_REVIEW:"0",FENRIR_BIFROST_FRONT_DOOR_REVIEW:door};
    const recovery=await route("/auth/confirm?token_hash=fixture&type=recovery",{config});
    assert.equal(recovery.headers.get("location"),app+"/account-recovery");
    await withProvider(async()=>{
      const session=await route("/api/auth/session",{config,cookie:access});
      assert.equal((await session.json()).authenticated,true);
    });
    await withProvider(async()=>{
      for (const path of ["/api/auth/session","/api/account"]) {
        const data=await (await route(path,{config,cookie:access})).json();
        assert.equal(data.authenticated,false);
        assert.equal(data.mfaPending,true);
      }
      const blocked=await route("/api/cloud/playbooks",{config,cookie:access});
      assert.equal(blocked.status,403);
      assert.equal((await blocked.json()).error,"mfa_required");
    },{assurance:pending});
  }
});

test("closed staging hides registration on the home page and ignores old signup links",async()=>{
  const shell=await fs.readFile(new URL("../public/index.html",import.meta.url),"utf8");
  const config={...env,FENRIR_SIGNUP_REVIEW:"0",ASSETS:{fetch:()=>new Response(shell)}};
  for (const path of ["/","/index.html","/?action=signup"]) {
    const html=await (await route(path,{config})).text();
    assert.ok(html.includes('data-botd-environment="staging"'));
    assert.ok(html.includes('document.body.dataset.botdEnvironment !== "staging"'));
    assert.doesNotMatch(html,/href="\/heimdall\/register"|Sign in or create your account/);
  }
});

test("production keeps the original signup contract without contacting live services",async()=>{
  const origin="https://app.botdhockey.com";
  const config={...env,ENVIRONMENT:"production",APP_URL:origin,
    SUPABASE_URL:"https://stcobnlzdbkoakgvfaez.supabase.co",FENRIR_SHARED_AUTH_REVIEW:"0",FENRIR_SIGNUP_REVIEW:"0"};
  const original=globalThis.fetch;
  let requested=false;
  globalThis.fetch=async url=>{
    assert.equal(new URL(url).pathname,"/auth/v1/signup");
    requested=true;
    return Response.json({id:user.id});
  };
  try {
    const response=await route("/api/auth/signup",{...signupPost,config,headers:{...signupPost.headers,Origin:origin}});
    assert.equal(response.status,200);
    assert.equal(requested,true);
  } finally { globalThis.fetch=original; }
});

// Exercise the actual staging configuration with a simulated provider.
test("staging retains shared assurance across the release gate", async () => {
  const { vars } = JSON.parse(await fs.readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  const config = { ...env, ...vars };
  assert.equal(vars.FENRIR_SHARED_AUTH_REVIEW, "1");
  assert.equal(vars.FENRIR_SIGNUP_REVIEW, "0");
  assert.equal(vars.FENRIR_BIFROST_FRONT_DOOR_REVIEW, "1");
  assert.equal((await route("/heimdall", {config})).status, 200);
  for(const path of ["/api/bifrost/identity","/api/bifrost/profile"]){
   assert.equal((await route(path,{config,cookie:access})).status,404,path);
  }
  await withProvider(async calls=>{
   const res=await route("/api/auth/session",{config,cookie:access});
   assert.equal((await res.json()).authenticated,true);
   assert(calls.includes("/rest/v1/rpc/fenrir_playbook_assurance"));
  });
  await withProvider(async calls=>{
   for(const path of ["/api/auth/session","/api/account"]) {
     const res=await route(path,{config,cookie:access});
     const data=await res.json();
     assert.equal(data.authenticated,false);
     assert.equal(data.mfaPending,true);
   }
   for(const method of ["GET","POST"]){
     const res=await route("/api/cloud/playbooks",{config,cookie:access,method,headers:{Origin:app,"X-BOTD-Account":user.id}});
     assert.equal(res.status,403);
     assert.equal((await res.json()).error,"mfa_required");
   }
   assert(calls.every(p=>["/auth/v1/user","/rest/v1/rpc/fenrir_playbook_assurance"].includes(p)));
  },{assurance:pending});
});

test("verified workshop keeps the hearth separate from optional adult enrollment", async () => {
  await withProvider(async calls => {
    for (const flag of ["0", "1"]) {
      const config = {...env, FENRIR_ADULT_IDENTITY_REVIEW:flag, FENRIR_SIGNUP_REVIEW:"0"};
      const page = await route("/saikujo", {cookie:access, config});
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.match(html, /id="pause-room"/);
      assert.match(html, /id="identity-consent" hidden/);
      assert.equal(html.includes('id="identity-panel" hidden'), flag === "0");
      assert.ok(!html.includes('data-enabled="1"'));
      assert.ok(!html.includes(user.id));
    }
    assert.ok(!calls.some(path => path.includes("yggdrasil")));
  });
  const denied = await route("/saikujo");
  assert.equal(denied.status, 303);
  assert.equal(await denied.text(), "");
});

test("closed workshop reads only the verified caller link and never accepts a challenge", async () => {
  const path = "/api/bifrost/link-status";
  const {vars} = JSON.parse(await fs.readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
  const config = {...env,...vars};
  assert.equal(config.FENRIR_ADULT_IDENTITY_REVIEW,"0");
  const registry = init => {
    assert.deepEqual(JSON.parse(init.body),{p_challenge:null});
    assert.equal(init.headers.get("Authorization"),"Bearer fixture-access");
    return Response.json({state:"linked",person:user.id,challenge:user.id});
  };
  await withProvider(async calls=>{
    const r=await route(path+"?actor=ignored&challenge=ignored",{config,cookie:access});
    assert.equal(r.status,200);
    assert.match(r.headers.get("Cache-Control"),/no-store/);
    assert.deepEqual(await r.json(),{state:"linked"});
    assert.equal(calls.filter(x=>x.includes("yggdrasil")).length,1);
  },{registry});
  for(const state of ["eligible","unavailable","unexpected"]) {
    await withProvider(async ()=>{
      const r=await route(path,{config,cookie:access});
      assert.equal(r.status,503);
      assert.deepEqual(await r.json(),{state:"unconfirmed"});
    },{registry:()=>Response.json({state,challenge:user.id})});
  }
  await withProvider(async calls=>{
    assert.equal((await route(path,{config})).status,401);
    assert.equal((await route(path,{config,cookie:access+"; __Host-botd_recovery_access=fixture"})).status,403);
    assert.equal((await route(path,{config,cookie:access})).status,403);
    assert.equal((await route(path,{config:{...config,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"},cookie:access})).status,404);
    assert.ok((await route(path,{method:"POST",cookie:access,config})).status>=400);
    assert.ok(!calls.some(x=>x.includes("yggdrasil")));
  },{registry,assurance:pending});
});

test("a hidden workshop drops a late link result",async()=>{
  let finish;
  const el={"identity-panel":{hidden:true},"link-status":{},"saikujo-signout":{addEventListener(){}},"saikujo-status":{}};
  const events={};
  const doc={visibilityState:"visible",getElementById:id=>el[id],addEventListener:(k,f)=>events[k]=f};
  attachSaikujo(doc,()=>new Promise(resolve=>finish=resolve),{addEventListener(){}});
  doc.visibilityState="hidden";
  events.visibilitychange();
  finish(Response.json({state:"linked"}));
  await new Promise(resolve=>setImmediate(resolve));
  assert.doesNotMatch(el["link-status"].textContent,/is linked/);
});

test("the hearth can be dismissed, replayed, or left without writing data", async () => {
  const {attachHearth} = await import("../public/command-center.js");
  const events = {};
  const element = id => ({addEventListener(type, fn) {events[id+type] = fn;}});
  const dialog = {...element("room"), showModal(){this.open=true;}, close(){this.open=false;}};
  const fields = {"pause-room":dialog, sit:element("sit"), "pause-next":element("next"), "pause-prompt":{}};
  const doc = {...element("doc"),getElementById:id=>fields[id]};
  attachHearth(doc);
  events.sitclick();
  const start = fields["pause-prompt"].textContent;
  assert.match(start, /Baku/);
  events.nextclick();
  assert.notEqual(fields["pause-prompt"].textContent,start);
  doc.visibilityState="hidden";
  events.docvisibilitychange();
  assert.equal(dialog.open,false);
  events.sitclick();
  assert.equal(fields["pause-prompt"].textContent,start);
  for (let i=0;i<3;i++) events.nextclick();
  assert.equal(dialog.open,false);
});

test("adult link requires review and confirmation, cancels stale consent and never retries an uncertain write", async () => {
  const {attachAdultIdentity} = await import("../public/command-center.js");
  const fields={}, events={}, calls=[];
  for (const key of ["identity-panel","identity-state","identity-enroll","identity-check",
    "identity-consent","identity-accept","identity-cancel","saikujo-signout"]) {
    fields[key] = {focus(){},addEventListener(type,fn){events[key+type]=fn;}};
  }
  const doc = {getElementById:id=>fields[id],addEventListener(type,fn){events[type]=fn;}};
  const win = {addEventListener(){},async fetch(path, options) {
    calls.push(options.method);
    if (options.method==="POST") throw Error("synthetic interruption");
    return Response.json({ok:true,state:"eligible",challenge:user.id});
  }};
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  attachAdultIdentity(doc,win);
  await settle();
  events["identity-enrollclick"]();
  events["identity-cancelclick"]();
  events["identity-acceptclick"]();
  assert.deepEqual(calls,["GET"]);
  events["identity-checkclick"]();
  await settle();
  events["identity-enrollclick"]();
  doc.visibilityState="hidden";
  events.visibilitychange();
  events["identity-acceptclick"]();
  assert.deepEqual(calls,["GET","GET"]);
  doc.visibilityState="visible";
  events.visibilitychange();
  await settle();
  events["identity-enrollclick"]();
  events["identity-acceptclick"]();
  events["identity-acceptclick"]();
  await settle();
  assert.deepEqual(calls,["GET","GET","GET","POST"]);
  assert.match(fields["identity-state"].textContent,/could not be confirmed/);
});

test("Bifröst launches only fixed destinations after fresh linked checks", async () => {
  const registry = () => Response.json({state:"linked"});
  const academy = init => {
    assert.equal(init.headers.get("Authorization"), "Bearer fixture-access");
    assert.deepEqual(JSON.parse(init.body), {});
    return Response.json(true);
  };
  for (const [app, target] of [["academy","https://academy.botdhockey.com/family.html?mode=choose"],["studio","/"]]) {
    const path = "/api/bifrost/launch/" + app;
    await withProvider(async calls => {
      const r = await route(path + "?next=https://example.invalid&actor=ignored", {cookie:access});
      assert.equal(r.status,303);
      assert.equal(r.headers.get("Location"),target);
      assert.match(r.headers.get("Cache-Control"),/no-store/);
      assert.equal(await r.text(),"");
      assert.equal(calls.filter(p => p.includes("yggdrasil")).length,1);
      assert.equal(calls.filter(p => p.includes("academy_account")).length,app === "academy" ? 1 : 0);
    }, {registry,academy});
    await withProvider(async calls => {
      assert.equal((await route(path)).status,401);
      assert.equal((await route(path,{cookie:access})).status,403);
      assert.equal((await route(path,{cookie:access,config:{...env,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"}})).status,404);
      assert.ok(!calls.some(p => p.includes("yggdrasil") || p.includes("academy_account")));
    }, {assurance:pending});
    await withProvider(async calls => {
      assert.equal((await route(path,{cookie:access})).headers.get("Location"),"/saikujo");
      assert.ok(!calls.some(p => p.includes("academy_account")));
    }, {registry:() => Response.json({state:"eligible"})});
  }
  for (const value of [false, "true", {verified:true}]) {
    await withProvider(async () => {
      const r = await route("/api/bifrost/launch/academy",{cookie:access});
      assert.equal(r.headers.get("Location"),"/heimdall");
    }, {registry, academy:() => Response.json(value)});
  }
});

test("linked navigation returns to direct links when the workshop is hidden", async () => {
  const elements = {
    "identity-panel":{hidden:true}, "link-status":{}, "saikujo-status":{},
    "saikujo-signout":{addEventListener(){}}, "launch-academy":{}, "launch-studio":{}
  };
  const events = {};
  const doc = {visibilityState:"visible", getElementById:id => elements[id],
    addEventListener:(key,callback) => events[key] = callback};
  attachSaikujo(doc, async () => Response.json({state:"linked"}), {addEventListener(){}});
  await new Promise(resolve => setImmediate(resolve));
  for (const app of ["academy","studio"]) {
    assert.equal(elements["launch-"+app].href, "/api/bifrost/launch/"+app);
  }
  doc.visibilityState = "hidden";
  events.visibilitychange();
  assert.equal(elements["launch-academy"].href,"https://academy.botdhockey.com/");
  assert.equal(elements["launch-studio"].href,"/");
});

const familyConfig = {...env, FENRIR_FAMILY_REVIEW:"1"};
const fixtureCookie = id => "__Host-botd_access=test." +
  Buffer.from(JSON.stringify({session_id:id})).toString("base64url") + ".fixture";
const familyCookie = fixtureCookie(crypto.randomUUID());
const children = ["North","South","West"].map(display_name =>
  ({id:crypto.randomUUID(),display_name,profile_kind:"dependent"}));
const familyApi = {
  registry:() => Response.json({state:"linked"}),
  roster:() => Response.json(children),
  enroll:() => Response.json("pending-review")
};
const familyRequest = (body, options={}) => route("/api/bifrost/family",{
  config:familyConfig, method:"POST", body:JSON.stringify(body), cookie:familyCookie,
  headers:{Origin:app,"Content-Type":"application/json"}, ...options
});

test("family pilot defaults closed and rejects origin, recovery and selector overrides", async () => {
  await withProvider(async calls => {
    const body = {action:"preview"};
    assert.equal((await familyRequest(body,{config:env})).status,404);
    assert.equal((await familyRequest(body,{headers:{"Content-Type":"application/json"}})).status,400);
    assert.equal((await familyRequest(body,{cookie:familyCookie+"; __Host-botd_recovery=fixture"})).status,403);
    assert.equal((await familyRequest({...body,athlete:children[0].id})).status,400);
    assert.equal((await familyRequest({action:"confirm"})).status,400);
    assert.equal((await familyRequest(body,{cookie:""})).status,401);
    assert.ok(!calls.some(p => p.includes("yggdrasil") || p.includes("family_list")));
  },familyApi);
  for (const options of [{assurance:pending},{registry:() => Response.json({state:"eligible"})}]) {
    await withProvider(async calls => {
      assert.equal((await familyRequest({action:"preview"})).status,403);
      assert.ok(!calls.some(p => p.includes("family_list") || p.includes("enroll_pilot")));
    },{...familyApi,...options});
  }
});

test("signed caller preview binds names, exact roster and session to one explicit submission", async () => {
  let roster = children;
  let written;
  await withProvider(async calls => {
    const html = await (await route("/saikujo",{cookie:familyCookie,config:familyConfig})).text();
    assert.match(html,/id="family-review">/);
    assert.match(await (await route("/saikujo",{cookie:familyCookie})).text(),/id="family-review" hidden/);
    const result = await familyRequest({action:"preview"});
    assert.match(result.headers.get("Cache-Control"),/no-store/);
    const data = await result.json();
    assert.deepEqual(Object.keys(data).sort(),["names","review","state"]);
    assert.deepEqual(data.names.sort(),["North","South","West"]);
    const body = {action:"confirm",review:data.review};
    assert.equal((await familyRequest(body,{cookie:fixtureCookie(crypto.randomUUID())})).status,409);
    roster = children.slice(1);
    assert.equal((await familyRequest(body)).status,403);
    roster = [{...children[0],id:crypto.randomUUID()},...children.slice(1)];
    assert.equal((await familyRequest(body)).status,409);
    roster = [{...children[0],display_name:"Different"},...children.slice(1)];
    assert.equal((await familyRequest(body)).status,409);
    assert.ok(!calls.some(p => p.includes("enroll_pilot")));
    roster = [...children].reverse();
    assert.deepEqual(await (await familyRequest(body)).json(),{state:"pending-review"});
    assert.deepEqual(JSON.parse(written.body),{});
    assert.equal(written.headers.get("Authorization"),"Bearer "+familyCookie.split("=")[1]);
    assert.equal(calls.filter(p => p.includes("enroll_pilot")).length,1);
  },{...familyApi,roster:() => Response.json(roster),enroll:init => {
    written=init;
    return Response.json("pending-review");
  }});
});

test("ambiguous signed enrollment stops without a retry", async () => {
  await withProvider(async calls => {
    const {review} = await (await familyRequest({action:"preview"})).json();
    const reply = await familyRequest({action:"confirm",review});
    assert.equal(reply.status,503);
    assert.deepEqual(await reply.json(),{state:"check-required"});
    assert.equal(calls.filter(p => p.includes("enroll_pilot")).length,1);
  },{...familyApi,enroll:() => {throw Error("lost");}});
});

test("guardian preview clears names, ignores late responses and prevents double submit", async () => {
  const events = {};
  const elems = {};
  for (const id of ["family-review","family-preview","family-confirm","family-cancel","family-names","family-result","saikujo-signout"]) {
    elems[id] = {addEventListener(type, fn){events[id+type]=fn;}};
  }
  const names = [];
  elems["family-names"].replaceChildren = () => {names.length=0;};
  elems["family-names"].append = item => names.push(item.textContent);
  const doc = {getElementById:id=>elems[id], createElement:()=>({}),visibilityState:"visible",
    addEventListener(type,fn){events[type]=fn;}};
  const answer = () => Response.json({state:"review",review:"a".repeat(64),names:["A","B","C"]});
  let finish;
  let writes=0;
  let previews=0;
  const send = async (_,init) => {
    if (JSON.parse(init.body).action === "preview") {
      if (++previews === 1) return new Promise(resolve => {finish=resolve;});
      return answer();
    }
    writes++;
    throw Error("lost response");
  };
  attachFamilyReview(doc,send,doc);
  const late=events["family-previewclick"]();
  events.pagehide();
  finish(answer());
  await late;
  assert.deepEqual(names,[]);
  await events["family-previewclick"]();
  assert.deepEqual(names,["A","B","C"]);
  events["family-cancelclick"]();
  assert.deepEqual(names,[]);
  await events["family-confirmclick"]();
  assert.equal(writes,0);
  await events["family-previewclick"]();
  await Promise.all([events["family-confirmclick"](),events["family-confirmclick"]()]);
  assert.equal(writes,1);
  assert.deepEqual(names,[]);
  assert.match(elems["family-result"].textContent,/Check enrollment status/);
  assert.equal(elems["family-preview"].disabled,true);
});
