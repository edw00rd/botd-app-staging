import catalog from "./catalog.js";
export const origin = "https://staging.botdhockey.com";
export const agentOrigin = "https://mimir-link-lab.botdhockey.com";
const hex = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const time = () => Math.floor(Date.now()/1000);
const fail = (status=400) => {throw new Response(null,{status,headers:{"Cache-Control":"no-store"}})};
function check(ok,status) {if(!ok) fail(status)}
function exact(obj,keys) {
  check(obj && typeof obj==="object" && !Array.isArray(obj) &&
    Object.keys(obj).sort().join(" ")===keys.split(" ").sort().join(" "));
  for(const key of keys.split(" ")) check(Object.hasOwn(obj,key));
}
async function body(req) {
  check(req.headers.get("Content-Type")==="application/json" && req.body,415);
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let n=0,text="";
  const reader=req.body.getReader();
  for(;;){
    const {done,value}=await reader.read();
    if(done) break;
    n+=value.byteLength;
    if(n>16384){await reader.cancel();fail(413)}
    text+=decoder.decode(value,{stream:true});
  }
  try {return JSON.parse(text+decoder.decode())} catch {fail()}
}
const canonical=x=>Array.isArray(x)?"["+x.map(canonical).join(",")+"]":x&&typeof x==="object"?
 "{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+canonical(x[k])).join(",")+"}":JSON.stringify(x);
export async function digest(text) {
  const buf=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,"0")).join("");
}
export function validate(doc){
  exact(doc,"environment registrations version");
  check(doc.environment==="lab" && doc.version===1 && Array.isArray(doc.registrations)
    && doc.registrations.length>0 && doc.registrations.length<=6);
  const used=new Set();
  for(const r of doc.registrations){
    exact(r,"application dataset interval_hours retention_days verification auth notify");
    const {application:id,dataset:ds,interval_hours:h,retention_days:d}=r;
    check(typeof id==="string" && typeof ds==="string" && Object.hasOwn(catalog.applications,id)
      && Object.hasOwn(catalog.datasets,ds) && !used.has(id));
    used.add(id);
    const app=catalog.applications[id], policy=catalog.datasets[ds];
    check(app.datasets.includes(ds) && app.routes.includes(r.notify) &&
      (r.auth==="mtls-token" || (r.auth==="mtls" && app.minimum_auth==="mtls")));
    check(Number.isInteger(h)&&h>=policy.min_hours&&h<=168&&Number.isInteger(d)&&d>0&&d<=policy.max_days&&24*d>=h);
    check(r.verification===({sqlite:"sqlite-query",postgres:"postgres-restore",artifact:"artifact-readback"})[policy.kind]);
  }
}
function verifyReport(r,active,now){
  exact(r,"version draft at history expires");
  check(r.version===1 && r.draft===active.hash && Number.isInteger(r.at) && r.at>=now-300 && r.at<=now+60);
  const rows=active.doc.registrations;
  const datasets=[...new Set(rows.map(x=>x.dataset))];
  exact(r.history,datasets.join(" "));
  for(const events of Object.values(r.history)){
    check(Array.isArray(events)&&events.length>0&&events.length<=4);
    let last=0;
    for(const e of events){
      check(Array.isArray(e)&&e.length===2&&Number.isInteger(e[0])&&e[0]>=last&&e[0]<=r.at
        && typeof e[1]==="string" && (e[1]==="" || hex.test(e[1])));
      last=e[0];
    }
  }
  check(r.expires&&typeof r.expires==="object"&&!Array.isArray(r.expires));
  for(const [scope,t] of Object.entries(r.expires))
    check(rows.some(x=>x.auth==="mtls-token" && x.application+"/"+x.dataset===scope)&&Number.isSafeInteger(t)&&t>0);
}
function publicView(s,now){
  return {generation:s.generation,active:s.active||null,report:s.report||null,
    pending:s.pending?.until>now?{hash:s.pending.hash,until:s.pending.until}:null,
    seen:s.seen||0,online:!!s.seen&&now-s.seen<180,expires:s.expires||0,
    audit:s.audit.slice(-10)};
}
export function enabled(env){
  return env.ENVIRONMENT==="staging"&&env.APP_URL===origin&&env.MIMIR_LAB==="1"&&
    !!env.MIMIR_DB&&uuid.test(env.MIMIR_OWNER||"");
}
async function machine(req,env,now){
  const peer=req.cf?.tlsClientAuth;
  check(peer?.certVerified==="SUCCESS"&&peer.certRevoked==="0"&&peer.certPresented==="1"&&
    !req.headers.has("Cookie")&&!req.headers.has("Origin"),403);
  const tok=req.headers.get("Authorization")||"";
  check(/^Bearer [a-f0-9]{64}$/.test(tok),403);
  const hash=await digest(tok.slice(7));
  const keys=JSON.parse(env.MIMIR_KEYS||"[]");
  const credential=keys.find(k=>hex.test(k.cert)&&peer.certFingerprintSHA256?.toLowerCase()===k.cert&&
     k.sha===hash&&Number.isSafeInteger(k.exp)&&k.exp>now);
  check(credential,403);
  return credential.exp;
}
const json=value=>Response.json(value,{headers:{"Cache-Control":"private, no-store"}});
export async function archive(req,env,session,page){
 try{
  const url=new URL(req.url), path=url.pathname, now=time();
  const agent=path==="/api/archive/agent";
  check(enabled(env)&&url.origin===(agent?agentOrigin:origin)&&!url.search,404);
  const read=req.method==="GET";
  let user,expiry;
  if(agent){
    check(req.method==="POST",405);
    expiry=await machine(req,env,now);
  }else{
    check(!req.headers.has("Authorization"),403);
    if(!read)check(req.method==="POST"&&req.headers.get("Origin")===origin&&req.headers.get("X-Mimir-Review")==="1",403);
    user=await session();
    check(user&&user.id===env.MIMIR_OWNER&&uuid.test(user.sid)&&user.mfa===true,403);
    if(read&&["/saikujo/archive","/api/archive/dashboard.js"].includes(path))return page();
  }
  const db=env.MIMIR_DB;
  const row=await db.prepare("SELECT revision,body FROM mimir_lab WHERE id=1").first();
  const s=JSON.parse(row.body);
  check(!s.owner||s.owner===env.MIMIR_OWNER,403);
  s.owner=env.MIMIR_OWNER;
  if(read&&path==="/api/archive/status")return json(publicView(s,now));
  check(!read,405);
  const b=await body(req); check(time()-now<30,408); if(agent) check(expiry>time(),403);
  let out;
  if(agent){
    exact(b,"generation report");
    if(b.report!==null){
      check(s.active&&s.generation===b.generation,409);
      verifyReport(b.report,s.active,now);
      check(!s.report||b.report.at>s.report.at,409);
      s.report=b.report;
    }
    s.seen=now;s.expires=expiry;
    out={generation:s.generation,active:s.active||null};
  }else if(path==="/api/archive/submit"){
    exact(b,"doc generation");
    check(b.generation===s.generation,409);
    validate(b.doc);
    const hash=await digest(canonical(b.doc));
    const ticket=crypto.randomUUID();
    s.pending={hash,doc:b.doc,until:now+300,sid:user.sid,owner:user.id,ticket};
    out={hash,ticket,until:s.pending.until};
  }else if(path==="/api/archive/approve"||path==="/api/archive/cancel"){
    exact(b,"hash ticket");
    const p=s.pending;
    check(p&&p.until>time()&&p.ticket===b.ticket&&p.hash===b.hash&&user.sid===p.sid&&user.id===p.owner,409);
    if(path.endsWith("/approve")){
      check(user.fresh===true,403);
      validate(p.doc);
      s.active={doc:p.doc,hash:p.hash};s.generation++;delete s.report;
    }
    delete s.pending;
    out={generation:s.generation};
  }else fail(404);
  if(!agent){
    s.audit.push({at:now,action:path.split("/").pop(),hash:out.hash||b.hash,by:user.id});
    s.audit=s.audit.slice(-50);
  }
  // One compare-and-swap covers approval, consumed ticket and audit entry.
  const saved=await db.prepare("UPDATE mimir_lab SET revision=revision+1,body=? WHERE id=1 AND revision=?")
    .bind(JSON.stringify(s),row.revision).run();
  check(saved.meta.changes===1,409);
  return json(out);
 }catch(e){return e instanceof Response?e:new Response(null,{status:503,headers:{"Cache-Control":"no-store"}})}
}
