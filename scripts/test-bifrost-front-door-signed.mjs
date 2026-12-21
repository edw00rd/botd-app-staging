// Copyright © 2026 FENRIR LLC. All rights reserved.
// Disposable, real-provider acceptance recipe. NOT a hosted or browser test.
// Run before any other fixture suite, against the exact Heimdall replay.
// No hosted keys, payments, network destination besides local Auth/Data API,
// or real identities are permitted. Discard the entire lab after execution.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const canonical = "https://dolbsnodupgppvwnnlgd.supabase.co";
const app = "https://staging.botdhockey.com";
const localhost = "http://127.0.0.1:54321";
const container = "supabase_db_fenrir-disposable";
const fixtureKey = "sb_publishable_" + "p".repeat(40);
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let count = 0;
class SafeTestError extends Error {}

function requireCheck(condition, label) {
  // Never print raw provider values or assert actual credential strings.
  if (!condition) throw new SafeTestError(label);
  count += 1;
  console.log("PASS " + label);
}

// A strict URL/route allowlist leaves the Worker environment checks intact.
// The fake publishable key is replaced only at the test transport boundary;
// the actual signed tokens and provider response bodies are NOT mocked.
export function mapWorkerRequest(input, init, anon) {
  const url = new URL(typeof input === "string" ? input : input.url);
  const method = init.method || "GET";
  const path = url.pathname;
  const allowed =
    (method === "GET" && path === "/auth/v1/user" && !url.search) ||
    (method === "POST" && path === "/auth/v1/token"
      && ["?grant_type=password", "?grant_type=refresh_token"].includes(url.search)) ||
    (method === "POST" && !url.search && (
      path === "/auth/v1/factors" ||
      /^\/auth\/v1\/factors\/[a-f0-9-]{36}\/(challenge|verify)$/.test(path) ||
      path === "/rest/v1/rpc/fenrir_playbook_assurance" ||
      path === "/rest/v1/rpc/fenrir_confirm_playbook_mfa" ||
      path === "/rest/v1/rpc/fenrir_begin_mfa_factor_add" ||
      path === "/rest/v1/rpc/fenrir_finish_mfa_factor_add"));
  const headers = new Headers(init.headers);
  if (url.origin !== canonical || url.username || url.password || url.hash ||
      !allowed || headers.get("apikey") !== fixtureKey) {
    throw new SafeTestError("Unexpected Worker outbound request");
  }
  headers.set("apikey", anon);
  // Legacy local gateway expects the anon bearer for unauthenticated Auth.
  // Preserve any actual provider-issued caller token unchanged.
  if (!headers.has("Authorization")) headers.set("Authorization", "Bearer " + anon);
  return [localhost + path + url.search, {
    ...init, headers, redirect:"error", signal:AbortSignal.timeout(12000)
  }];
}

// Only the already-reviewed local project's CLI status file is accepted.
export function parseLocalStatus(raw) {
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!m) continue;
    if (Object.hasOwn(values, m[1])) throw new SafeTestError("Duplicate local status field");
    values[m[1]] = m[2].replace(/^"|"$/g, "");
  }
  if (![localhost, "http://localhost:54321"].includes(values.API_URL)
      || !values.ANON_KEY || !values.SERVICE_ROLE_KEY
      || values.ANON_KEY === values.SERVICE_ROLE_KEY) {
    throw new SafeTestError("Expected disposable loopback CLI status");
  }
  return { anon:values.ANON_KEY, service:values.SERVICE_ROLE_KEY };
}

function docker(args, input) {
  try {
    return execFileSync("docker", args, {
      input, encoding:"utf8", stdio:["pipe","pipe","pipe"], timeout:15000,
    }).trim();
  } catch { throw new SafeTestError("Disposable Docker preflight/query failed"); }
}
function sql(statement) {
  return docker(["exec","-i",container,"psql","-X","-qAt","-U","postgres",
    "-d","postgres","-v","ON_ERROR_STOP=1","-f","-"], statement);
}

function preflight() {
  // Reject nonlocal Docker contexts and all overrides before reading keys.
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) {
    throw new SafeTestError("Docker environment overrides are prohibited");
  }
  const context = docker(["context","show"]);
  const endpoint = docker(["context","inspect",context,"--format","{{.Endpoints.docker.Host}}"]);
  requireCheck(endpoint.startsWith("unix://"), "local Docker socket");
  requireCheck(docker(["inspect",container,"--format","{{.Name}} {{.State.Running}}"]) ===
    "/" + container + " true", "exact disposable database running");
  requireCheck(docker(["inspect",container,"--format","{{range $key,$value := .NetworkSettings.Networks}}{{$key}}{{end}}"]) ===
    "supabase_network_fenrir-disposable", "exact disposable network");
  const gateway = "supabase_kong_fenrir-disposable";
  requireCheck(docker(["inspect",gateway,"--format","{{.Name}} {{.State.Running}}"]) ===
    "/" + gateway + " true", "exact disposable API gateway running");
  requireCheck(docker(["inspect",gateway,"--format","{{range $key,$value := .NetworkSettings.Networks}}{{$key}}{{end}}"]) ===
    "supabase_network_fenrir-disposable", "gateway on disposable network");
  const ports = JSON.parse(docker(["inspect",gateway,"--format","{{json .NetworkSettings.Ports}}"]));
  requireCheck(Object.values(ports).flat().some(p=>p?.HostPort==="54321"), "gateway owns local API port");
  // Reject any preexisting identities or application data in the test lab.
  // This is intentionally stricter than merely checking a host name.
  requireCheck(sql(`select (not exists(select 1 from auth.users)
    and not exists(select 1 from academy.athletes)
    and not exists(select 1 from yggdrasil_review.person)
    and to_regprocedure('public.fenrir_playbook_assurance()') is not null
    and to_regprocedure('public.yggdrasil_enroll_pilot()') is not null)::text;`) === "true",
    "empty replayed identity fixture");
  requireCheck(docker(["exec",container,"psql","-X","-qAt","-U","supabase_admin","-d","postgres",
    "-v","ON_ERROR_STOP=1","-c","select (not exists(select 1 from cron.job where active))::text;"]) === "true",
    "scheduled jobs inactive");
}

export function totp(secret, now = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secret.toUpperCase().replace(/=+$/, "")) {
    const n = alphabet.indexOf(ch);
    if (n < 0) throw new SafeTestError("Unexpected synthetic authenticator encoding");
    bits += n.toString(2).padStart(5,"0");
  }
  const key = Buffer.from((bits.match(/.{8}/g) || []).map(b=>parseInt(b,2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now/30000)));
  const digest = createHmac("sha1",key).update(counter).digest();
  return String((digest.readUInt32BE(digest.at(-1)&15)&0x7fffffff)%1000000).padStart(6,"0");
}

// A minimal simulated browser cookie jar: asserts actual response attributes,
// but does not claim browser enforcement, cross-site or concurrent correctness.
class Jar {
  values = new Map();
  capture(response) {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair,...attrs] = cookie.split(/;\s*/);
      const i = pair.indexOf("=");
      const name = pair.slice(0,i), value = pair.slice(i+1);
      if (!name.startsWith("__Host-botd_") || !attrs.includes("Path=/")
          || !attrs.includes("Secure") || !attrs.includes("HttpOnly")
          || !attrs.includes("SameSite=Lax") || attrs.some(a=>/^domain=/i.test(a))) {
        throw new SafeTestError("Unsafe session cookie attributes");
      }
      if (attrs.includes("Max-Age=0")) this.values.delete(name);
      else this.values.set(name,value);
    }
  }
  header() { return [...this.values].map(([k,v])=>k+"="+v).join("; "); }
  token() { return decodeURIComponent(this.values.get("__Host-botd_access") || ""); }
}
const route = "/api/bifrost/front-door";

async function main() {
  if (process.argv.length !== 4 || process.argv[2] !== "--disposable-only") {
    throw new SafeTestError("Usage: node scripts/test-bifrost-front-door-signed.mjs --disposable-only LOCAL_STATUS_FILE");
  }
  preflight();
  const {anon,service} = parseLocalStatus(readFileSync(process.argv[3],"utf8"));
  const nativeFetch = globalThis.fetch;
  // Private fixture creation uses admin key only in the direct local helper.
  // The Worker has no service-role or Stripe key and cannot route to them.
  async function provider(path,{method="POST",body,token=anon,key=anon}={}) {
    if (!/^\/(auth|rest)\/v1\//.test(path)) throw new SafeTestError("Unexpected local provider route");
    const res = await nativeFetch(localhost+path,{method,redirect:"error",
      headers:{apikey:key,Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body: body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
    const value = await res.json().catch(()=>null);
    return {status:res.status,ok:res.ok,value};
  }
  async function fixture() {
    const email=randomUUID()+"@example.invalid", password=randomBytes(24).toString("hex");
    const r=await provider("/auth/v1/admin/users",{token:service,key:service,
      body:{email,password,email_confirm:true}});
    requireCheck(r.ok && uuid.test(r.value?.id), "synthetic provider account created");
    return {email,password,id:r.value.id};
  }
  const tmp = root+"src/.signed-front-door-"+process.pid+".mjs";
  const original = readFileSync(root+"src/worker.js","utf8");
  const adapted = original.replace(/^import APP_HTML from .*?;\s*/, 'const APP_HTML = "<body>__BOTD_ACCOUNT_ID__</body>";\n');
  if (original === adapted) throw new SafeTestError("Exact Worker asset import unavailable");
  writeFileSync(tmp,adapted,{flag:"wx",mode:0o600});
  // No production source change: only the non-JS HTML import is adapted.
  globalThis.fetch = (input,init={}) => nativeFetch(...mapWorkerRequest(input,init,anon));
  const oldError=console.error;
  console.error=()=>{}; // Worker diagnostics may contain provider response data.
  try {
    const {default:worker}=await import(pathToFileURL(tmp));
    const env={ENVIRONMENT:"staging",APP_URL:app,SUPABASE_URL:canonical,
      SUPABASE_PUBLISHABLE_KEY:fixtureKey,FENRIR_SHARED_AUTH_REVIEW:"1",FENRIR_BIFROST_FRONT_DOOR_REVIEW:"1"};
    async function request(jar,path=route,{method="GET",body,origin=app,settings=env,save=true}={}) {
      const headers=new Headers();
      if (jar?.header()) headers.set("Cookie",jar.header());
      if (origin) headers.set("Origin",origin);
      if (body!==undefined) headers.set("Content-Type","application/json");
      const res=await worker.fetch(new Request(app+path,{method,headers,
        body:body===undefined?undefined:JSON.stringify(body)}),settings,{});
      if (save && jar) jar.capture(res);
      const value=await res.json().catch(()=>null);
      return {status:res.status,value,cookies:res.headers.getSetCookie().length,
        noStore:/no-store/.test(res.headers.get("Cache-Control")||"")};
    }
    async function state(jar,expected) {
      const r=await request(jar);
      requireCheck(r.status===200 && r.value?.state===expected && r.value?.ok===true
        && Object.keys(r.value).length===2 && r.noStore,"portal status "+expected+" (minimal, no-store)");
    }
    const login=(jar,who,opts={})=>request(jar,route,{method:"POST",
      body:{email:who.email,password:who.password},...opts});
    const user=await fixture(), other=await fixture();
    const jar=new Jar();
    await state(jar,"signed-out");
    const disabled=await login(jar,user,{settings:{...env,FENRIR_BIFROST_FRONT_DOOR_REVIEW:"0"}});
    requireCheck(disabled.status===404 && disabled.cookies===0,"disabled gate rejects password");
    const cross=await login(jar,user,{origin:"https://academy.botdhockey.com"});
    requireCheck(cross.status===403 && cross.cookies===0,"cross-origin password denied");
    const failed=await login(jar,{...user,password:randomBytes(24).toString("hex")});
    requireCheck(failed.status===401 && failed.cookies===0 && !jar.token(),"wrong password creates no session");
    const signed=await login(jar,user);
    requireCheck(signed.status===200 && signed.value?.mfaPending===false &&
      !signed.value?.user && signed.cookies>=2 && jar.token(),"ordinary sign-in issues protected cookies");
    await state(jar,"verified");
    const session=await request(jar,"/api/auth/session");
    requireCheck(session.value?.authenticated===true && session.value?.user?.id===user.id,
      "Playbook recognizes the same provider subject");
    const actual=await provider("/auth/v1/user",{method:"GET",token:jar.token()});
    requireCheck(actual.ok && actual.value?.id===user.id,"provider validates actual Worker-issued cookie token");
    const replacing=await login(jar,other);
    requireCheck(replacing.status===409 && replacing.cookies===0,"existing session cannot be replaced from portal");
    // Explicitly seed only synthetic pilot access, then use the actual Academy
    // RPC with the exact signed token. This is not cross-origin SSO.
    sql("insert into academy.pilot_accounts(user_id,enabled) values ('"+user.id+"'::uuid,true);");
    const academy=await provider("/rest/v1/rpc/academy_account_session_valid",{token:jar.token(),body:{}});
    requireCheck(academy.ok && academy.value===true,"Academy validates the same signed account session");
    const mfa=await request(jar,"/api/auth/mfa/status");
    requireCheck(mfa.status===200 && mfa.value?.canEnroll===true && mfa.value?.accountId===user.id
      && uuid.test(mfa.value?.sessionId),"fresh account eligible for existing MFA setup");
    const binding={accountId:user.id,sessionId:mfa.value.sessionId};
    const setup=await request(jar,"/api/auth/mfa/enroll",{method:"POST",body:binding});
    requireCheck(setup.status===200 && uuid.test(setup.value?.id) && typeof setup.value?.secret==="string",
      "local provider enrolls synthetic TOTP factor");
    const verified=await request(jar,"/api/auth/mfa/verify",{method:"POST",
      body:{...binding,factorId:setup.value.id,code:totp(setup.value.secret)}});
    requireCheck(verified.status===200 && verified.value?.ok===true && !verified.value?.access_token,
      "TOTP challenge upgrades session without returning tokens in JSON");
    await state(jar,"verified");
    const pending=new Jar();
    const pendingLogin=await login(pending,user);
    requireCheck(pendingLogin.status===200 && pendingLogin.value?.mfaPending===true,
      "fresh password session requires sticky MFA");
    await state(pending,"mfa-pending");
    const protectedApi=await request(pending,"/api/cloud/playbooks");
    requireCheck(protectedApi.status===403 && protectedApi.value?.error==="mfa_required",
      "MFA-pending direct resource request blocked");
    const rejected=await request(pending,"/api/auth/session",{save:false});
    requireCheck(rejected.value?.authenticated===false,"MFA-pending session is not ordinary authenticated");
    // Revoke the real signed session, retain the old access token intentionally
    // and omit refresh so this checks server-side revocation rather than refresh.
    const stale=new Jar();
    stale.values.set("__Host-botd_access",encodeURIComponent(jar.token()));
    const logout=await provider("/auth/v1/logout?scope=local",{token:jar.token()});
    requireCheck(logout.ok,"provider revokes the local fixture session");
    const denied=await request(stale);
    requireCheck(denied.status===200 && ["denied","session-unavailable"].includes(denied.value?.state),
      "revoked signed token never restores portal access");
    const direct=await request(stale,"/api/auth/session",{save:false});
    requireCheck(direct.value?.authenticated===false,"revoked token never restores app authentication");
    // A second ordinary account remains separate, with no pilot grant.
    const unlinked=new Jar();
    requireCheck((await login(unlinked,other)).status===200,"independent account can sign in");
    await state(unlinked,"verified");
    const different=await request(unlinked,"/api/auth/session");
    requireCheck(different.value?.user?.id===other.id && other.id!==user.id,"account identity remains separate");
    console.log("PASS signed front-door suite: "+count+" checks. Dispose of lab; no hosted acceptance implied.");
  } finally {
    globalThis.fetch=nativeFetch;console.error=oldError;unlinkSync(tmp);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error=>{
    // Error labels are generated here; sanitize unexpected errors rather than
    // printing stack traces, request data or provider diagnostics.
    const safe = error instanceof SafeTestError;
    console.log("FAIL signed suite: "+(safe?error.message:"unexpected local failure")+". Discard lab.");
    process.exitCode=1;
  });
}
