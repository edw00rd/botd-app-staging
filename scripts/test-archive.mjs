// Copyright © 2026 FENRIR LLC. All rights reserved.
// Synthetic requests to the actual Worker and browser adapter; no remote calls.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";


const source = new URL("../src/worker.js", import.meta.url);
const fixtureModule = new URL("../src/.heimdall-test-" + process.pid + ".mjs", import.meta.url);
await fs.writeFile(fixtureModule, (await fs.readFile(source, "utf8"))
  .replace(/^import APP_HTML from .*?;\s*/, 'const APP_HTML = "<body>synthetic</body>";\n'));
const { default: worker } = await import(fixtureModule.href);
await fs.unlink(fixtureModule);

import {DatabaseSync} from "node:sqlite";

export function db(){
 const sql=new DatabaseSync(":memory:");
 sql.exec(`CREATE TABLE IF NOT EXISTS mimir_lab (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL,
  body TEXT NOT NULL
);
INSERT OR IGNORE INTO mimir_lab VALUES(1,0,'{"generation":0,"audit":[]}');
`);
 return {sql,prepare(q){
   const stmt=sql.prepare(q);
   return {first:()=>stmt.get(),bind:(...args)=>({run:()=>({meta:stmt.run(...args)})})}
 }}
}
const uid=crypto.randomUUID(),sid=crypto.randomUUID();
const base='https://staging.botdhockey.com';
const token='a.'+Buffer.from(JSON.stringify({session_id:sid})).toString('base64url')+'.b';
const cookie='__Host-botd_access='+token;
const env={ENVIRONMENT:'staging',APP_URL:base,SUPABASE_URL:'https://dolbsnodupgppvwnnlgd.supabase.co',
 SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture_only_not_real',FENRIR_SHARED_AUTH_REVIEW:'1',FENRIR_BIFROST_FRONT_DOOR_REVIEW:'1',
 MIMIR_LAB:'1',MIMIR_OWNER:uid,MIMIR_DB:db()};
let assurance={state:'verified',required:true,protected:true,aal2:true,fresh:true,enrollment_allowed:false};
global.fetch=async u=>{
 const url=new URL(u); assert.equal(url.origin,env.SUPABASE_URL);
 if(url.pathname==='/auth/v1/user')return Response.json({id:uid,email:'test@example.invalid'});
 if(url.pathname==='/rest/v1/rpc/fenrir_playbook_assurance')return Response.json(assurance);
 throw Error('Unexpected provider path')
};
const page='/saikujo/archive';
const req=(path=page,opts={},c=cookie)=>worker.fetch(new Request(base+path,{headers:{Cookie:c}}),{...env,...opts},{});
assert.equal((await req(page,{MIMIR_LAB:'0'})).status,404);
assert.equal((await req(page,{},'')).status,403);
assert.equal((await req(page,{},cookie+'; __Host-botd_recovery_access=fixture')).status,403);
assert.equal((await req(page,{MIMIR_OWNER:crypto.randomUUID()})).status,403);
assert.equal((await req('/api/archive/status')).status,200);
assert.equal((await req('/api/archive/dashboard.js')).status,200);
assert.match(await (await req('/saikujo')).text(),/href="\/saikujo\/archive\/unlock"/);
const response=await req();
assert.equal(response.status,200);
assert.match(response.headers.get('cache-control'),/no-store/);
assert.match(await response.text(),/The Archive/);
assurance={...assurance,aal2:false,required:false,protected:false};
assert.equal((await req()).status,403);
console.log('PASS patched Worker routes with mocked Heimdall provider, recovery exclusion, owner and MFA gates');

const unlock='/saikujo/archive/unlock';
assert.equal((await req(unlock,{MIMIR_OWNER:crypto.randomUUID()})).status,403);
assert.equal((await req(unlock,{},cookie+'; __Host-botd_recovery_access=fixture')).status,403);
assert.equal((await req(unlock,{MIMIR_LAB:'0'})).status,404);
assert.equal((await req(unlock)).status,200);
assert.equal((await req('/api/archive/status')).status,403);
console.log('PASS setup page owner-only, recovery blocked, Archive remains locked');
assert.doesNotMatch(await (await req('/saikujo',{MIMIR_OWNER:crypto.randomUUID()})).text(),/archive\/unlock/);
assert.equal((await req('/api/archive/agent')).status,404);
assert.equal((await req(page,{FENRIR_SHARED_AUTH_REVIEW:'0'})).status,404);
const prod={...JSON.parse(await fs.readFile('wrangler.production.jsonc','utf8')).vars,MIMIR_LAB:'1',MIMIR_OWNER:uid,MIMIR_DB:env.MIMIR_DB};
for(const path of [page,unlock,'/api/archive/status'])assert.equal((await worker.fetch(new Request(prod.APP_URL+path,{headers:{Cookie:cookie}}),prod,{})).status,404);
const {script}=await import('../src/page.js');
const doc=JSON.parse(script.split('const initial=')[1].split(',catalog=')[0]);
assert.equal(doc.registrations.length,6);
assert.equal(new Set(doc.registrations.map(r=>r.dataset)).size,5);
const post=(action,data,origin=base)=>worker.fetch(new Request(base+'/api/archive/'+action,{method:'POST',headers:{Cookie:cookie,Origin:origin,'X-Mimir-Review':'1','Content-Type':'application/json'},body:JSON.stringify(data)}),env,{});
assurance={state:'verified',required:true,protected:true,aal2:true,fresh:false,enrollment_allowed:false};
assert.equal((await post('submit',{doc,generation:0},'https://other.invalid')).status,403);
const review=await post('submit',{doc,generation:0});
assert.equal(review.status,200);
const {hash,ticket}=await review.json();
assert.equal((await post('approve',{hash,ticket})).status,403);
assurance.fresh=true;
assert.equal((await post('approve',{hash,ticket})).status,200);
assert.equal((await post('approve',{hash,ticket})).status,409);
console.log('PASS synthetic owner, fresh MFA approval, replay denial, cross-origin and production isolation');
