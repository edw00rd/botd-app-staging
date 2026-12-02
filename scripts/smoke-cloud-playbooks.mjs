import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),"..");
const source=fs.readFileSync(path.join(root,"src/worker.js"),"utf8")
  .replace(/^import APP_HTML from .*?;\s*/, 'const APP_HTML="<body>__BOTD_ACCOUNT_ID__</body>";\n')
  + "\nexport {handleCloudPlaybooks,readLimitedText};\n";
const temp=path.join(root,`.cloud-smoke-${process.pid}.mjs`);
fs.writeFileSync(temp,source);
let originalFetch=globalThis.fetch;
try {
  const {handleCloudPlaybooks,readLimitedText}=await import(pathToFileURL(temp).href);
  class TestError extends Error { constructor(status,code,message){super(message);this.status=status;this.code=code;} }
  const uid="11111111-1111-4111-8111-111111111111";
  const bookId="33333333-3333-4333-8333-333333333333";
  const playId="44444444-4444-4444-8444-444444444444";
  const versionId="55555555-5555-4555-8555-555555555555";
  let subscribed=true,stale=false,deletedReplay=false,mismatchReplay=false;
  const calls=[];
  globalThis.fetch=async (url,init={})=>{
    const u=new URL(url),name=u.pathname.split("/").pop();
    calls.push({path:u.pathname,params:u.searchParams.toString(),method:init.method||"GET",headers:new Headers(init.headers),body:init.body?JSON.parse(init.body):null});
    if(name==="botd_playbooks"){
      if(init.method==="POST")return Response.json([{id:bookId,name:JSON.parse(init.body).name,revision:1}]);
      return Response.json([{id:bookId,name:"U13 Playbook",revision:1}]);
    }
    if(name==="botd_playbook_entries")return Response.json([{play_id:playId,sort_order:0,botd_plays:{id:playId,title:"Forecheck",revision:1}}]);
    if(name==="botd_plays")return Response.json([{id:playId,title:"Forecheck",revision:1,content:{name:"Forecheck",timeline:{movements:[]}}}]);
    if(name==="botd_teams")return Response.json([]);
    if(name==="botd_team_profiles")return Response.json([{profile:{teams:[],rosters:{A:[],B:[]}},revision:1}]);
    if(name==="botd_save_team_profile")return Response.json(stale?[]:[{revision:2}]);
    if(name==="botd_cloud_create_play")return Response.json([{play_id:playId,revision:1}]);
    if(name==="botd_save_play_draft")return Response.json(stale?[]:[{play_id:playId,revision:2,committed_version:JSON.parse(init.body).p_commit?2:1}]);
    if(name==="botd_play_versions")return Response.json([{id:versionId,play_id:playId,version_number:1,title:"Forecheck",kind:"play",created_at:"2026-11-30T00:00:00Z",content:{name:"Forecheck",timeline:{movements:[]}}}]);
    if(name==="botd_play_sources")return Response.json([]);
    if(name==="botd_save_play_once")return mismatchReplay?Response.json({code:"22023",message:"Request ID already used with different content"},{status:400}):deletedReplay?Response.json({code:"55000",message:"Saved play has been deleted or moved to Recently Deleted"},{status:400}):Response.json(stale?[]:[{play_id:playId,revision:2,committed_version:1}]);
    if(name==="botd_set_play_archived")return Response.json(stale?[]:[{play_id:playId,revision:4,committed_version:2,archived_at:JSON.parse(init.body).p_archive?"2026-12-01T00:00:00Z":null}]);
    if(name==="botd_set_playbook_archived")return Response.json(stale?[]:[{playbook_id:bookId,revision:2,archived_at:JSON.parse(init.body).p_archive?"2026-12-01T00:00:00Z":null}]);
    if(name==="botd_delete_trash")return Response.json(stale?0:1);
    if(name==="botd_copy_own_version"||name==="botd_fork_own_version")return Response.json([{play_id:playId,revision:1,committed_version:1}]);
    if(name==="botd_restore_play_version")return Response.json(stale?[]:[{play_id:playId,revision:3}]);
    throw new Error("Unexpected Supabase call: "+u.pathname);
  };
  const deps={
    AppError:TestError,
    requireSession:async()=>({user:{id:uid},accessToken:"test-jwt",cookieHeaders:[]}),
    userHasCoachProAccess:async()=>subscribed,
    assertSupabaseDataConfig:()=>{},
    jsonResponseWithCookies:(value,status)=>Response.json(value,{status}),
  };
  const env={SUPABASE_URL:"https://test.supabase.co",SUPABASE_PUBLISHABLE_KEY:"sb_publishable_fake"};
  const req=(method,p,body)=>new Request("https://staging.botdhockey.com"+p,{
    method,...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})
  });
  async function call(method,p,body){
    return handleCloudPlaybooks(req(method,p,body),env,p,deps);
  }
  async function rejection(thunk,status,code){
    await assert.rejects(thunk,error=>error.status===status&&error.code===code);
  }
  subscribed=false;
  await rejection(()=>call("GET","/api/cloud/playbooks"),403,"coach_subscription_required");
  subscribed=true;
  const list=await call("GET","/api/cloud/playbooks");
  assert.equal(list.status,200);
  assert.equal((await list.json()).playbooks[0].name,"U13 Playbook");
  assert.ok(!calls.at(-1).params.includes("content"),"Metadata listing must not transfer play JSON");
  assert.equal(calls.at(-1).headers.get("Authorization"),"Bearer test-jwt");
  const created=await call("POST","/api/cloud/playbooks",{name:"  U15 Tactics  "});
  assert.equal(created.status,201);
  assert.equal(calls.at(-1).body.owner_id,uid);
  const saved=await call("POST","/api/cloud/plays",{
    playbookId:bookId,title:"Breakout",kind:"drill",
    content:{name:"Breakout",timeline:{movements:[]}}
  });
  assert.equal(saved.status,201);
  assert.equal((await saved.json()).play.play_id,playId);
  assert.equal(calls.at(-1).body.p_playbook_id,bookId);
  assert.equal(calls.at(-1).body.p_kind,"drill");
  assert.ok(!calls.at(-1).headers.get("apikey").startsWith("sb_secret_"));
  const metadata=await call("GET",`/api/cloud/playbooks/${bookId}/plays`);
  assert.equal((await metadata.json()).plays.length,1);
  assert.ok(!calls.at(-1).params.includes("content"));
  const loaded=await call("GET",`/api/cloud/plays/${playId}`);
  assert.equal((await loaded.json()).play.content.name,"Forecheck");
  const revised=await call("PUT",`/api/cloud/plays/${playId}`,{
    title:"New Forecheck",expectedRevision:1,content:{name:"New Forecheck"}
  });
  assert.equal((await revised.json()).play.revision,2);
  assert.equal(calls.at(-1).body.p_expected_revision,1);
  assert.equal(calls.at(-1).body.p_commit,true);
  const draft=await call("PUT",`/api/cloud/plays/${playId}`,{title:"Working draft",kind:"drill",expectedRevision:1,content:{name:"Working draft"},commit:false});
  assert.equal((await draft.json()).play.committed_version,1);assert.equal(calls.at(-1).body.p_commit,false);
  const history=await call("GET",`/api/cloud/plays/${playId}/versions`);assert.equal((await history.json()).versions[0].id,versionId);
  const preview=await call("GET",`/api/cloud/plays/${playId}/versions/${versionId}`);assert.equal((await preview.json()).version.content.name,"Forecheck");
  const restore=await call("POST",`/api/cloud/plays/${playId}/versions/${versionId}/restore`,{expectedRevision:2});assert.equal((await restore.json()).play.revision,3);
  const fork=await call("POST",`/api/cloud/plays/${playId}/versions/${versionId}/fork`,{playbookId:bookId,title:"Fork"});assert.equal((await fork.json()).play.committed_version,1);
  const copy=await call("POST","/api/cloud/plays",{playbookId:bookId,title:"Copy",sourcePlayId:playId,sourceVersionNumber:1,content:{name:"Copy",teams:[{name:"private"}],rosters:{A:[]}}});assert.equal((await copy.json()).play.committed_version,1);assert.equal(calls.at(-1).body.p_version,versionId);assert.equal(calls.at(-1).body.p_content.teams,undefined);
  const requestId="66666666-6666-4666-8666-666666666666";
  const once=await call("POST","/api/cloud/plays",{playbookId:bookId,title:"Retry",kind:"drill",content:{name:"Retry"},requestId});assert.equal(once.status,201);assert.equal(calls.at(-1).body.p_request,requestId);
  const onceUpdate=await call("PUT",`/api/cloud/plays/${playId}`,{title:"Retry",kind:"drill",expectedRevision:1,content:{name:"Retry"},requestId,commit:false});assert.equal(onceUpdate.status,200);assert.equal(calls.at(-1).body.p_request,requestId);assert.equal(calls.at(-1).body.p_commit,false);
  const trash=await call("GET","/api/cloud/trash");assert.equal(trash.status,200);const trashData=await trash.json();assert.ok(Array.isArray(trashData.plays)&&Array.isArray(trashData.playbooks));assert.ok(calls.slice(-2).every(c=>c.params.includes("archived_at=not.is.null")&&c.params.includes(uid)));
  const archivedBook=await call("POST",`/api/cloud/playbooks/${bookId}/archive`,{expectedRevision:1});assert.equal((await archivedBook.json()).playbook.playbook_id,bookId);assert.equal(calls.at(-1).body.p_archive,true);
  const restoredBook=await call("POST",`/api/cloud/playbooks/${bookId}/unarchive`,{expectedRevision:2});assert.equal(restoredBook.status,200);assert.equal(calls.at(-1).body.p_archive,false);
  await rejection(()=>call("POST","/api/cloud/trash/purge",{kind:"play",id:playId,expectedRevision:4}),400,"confirmation_required");
  const purged=await call("POST","/api/cloud/trash/purge",{kind:"play",id:playId,expectedRevision:4,confirm:true});assert.equal((await purged.json()).deleted,1);assert.equal(calls.at(-1).body.p_id,playId);
  const emptied=await call("POST","/api/cloud/trash/purge",{kind:"all",confirm:true});assert.equal((await emptied.json()).deleted,1);assert.equal(calls.at(-1).body.p_id,null);
  deletedReplay=true;
  await rejection(()=>call("POST","/api/cloud/plays",{playbookId:bookId,title:"Retry",kind:"drill",content:{name:"Retry"},requestId}),409,"revision_conflict");
  deletedReplay=false;
  mismatchReplay=true;
  await rejection(()=>call("POST","/api/cloud/plays",{playbookId:bookId,title:"Retry",kind:"drill",content:{name:"Different"},requestId}),409,"revision_conflict");
  mismatchReplay=false;
  const archive=await call("POST",`/api/cloud/plays/${playId}/archive`,{expectedRevision:3});assert.equal(archive.status,200);assert.equal(calls.at(-1).body.p_archive,true);
  const unarchive=await call("POST",`/api/cloud/plays/${playId}/unarchive`,{expectedRevision:4});assert.equal(unarchive.status,200);assert.equal(calls.at(-1).body.p_archive,false);
  const profile=await call("GET","/api/cloud/team-profile");assert.equal((await profile.json()).profile.revision,1);assert.ok(calls.at(-1).params.includes(uid));
  const payload={teams:[{id:"A"},{id:"B"}],rosters:{A:[],B:[]}};
  const profileSaved=await call("PUT","/api/cloud/team-profile",{profile:payload,expectedRevision:1});assert.equal((await profileSaved.json()).revision,2);assert.equal(calls.at(-1).body.p_expected_revision,1);
  stale=true;
  await rejection(()=>call("POST","/api/cloud/trash/purge",{kind:"playbook",id:bookId,expectedRevision:2,confirm:true}),409,"revision_conflict");
  await rejection(()=>call("POST",`/api/cloud/plays/${playId}/unarchive`,{expectedRevision:4}),409,"revision_conflict");
  await rejection(()=>call("PUT","/api/cloud/team-profile",{profile:payload,expectedRevision:1}),409,"revision_conflict");
  await rejection(()=>call("PUT",`/api/cloud/plays/${playId}`,{
    title:"Stale edit",expectedRevision:1,content:{name:"Stale"}
  }),409,"revision_conflict");
  await rejection(()=>call("POST","/api/cloud/plays",{playbookId:bookId,title:"X",content:{big:"x".repeat(270000)}}),413,"play_too_large");
  await rejection(()=>call("POST","/api/cloud/plays",{playbookId:"invalid",title:"X",content:{}}),400,"invalid_id");
  await rejection(()=>call("GET","/api/cloud/not-a-route"),404,"not_found");
  // Stream limits use actual bytes, not Content-Length or decoded character count.
  const enc=new TextEncoder(),bytes=enc.encode("a🏒z");
  const streamRequest=(parts,headers={})=>new Request("https://staging.botdhockey.com/api/test",{method:"POST",duplex:"half",headers,body:new ReadableStream({start(c){for(const part of parts)c.enqueue(part);c.close()}})});
  assert.equal(await readLimitedText(streamRequest([bytes.slice(0,3),bytes.slice(3)]),bytes.length),"a🏒z");
  await assert.rejects(()=>readLimitedText(streamRequest([bytes]),bytes.length-1),error=>error.status===413&&error.code==="request_too_large");
  await assert.rejects(()=>readLimitedText(streamRequest([enc.encode("x")],{"Content-Length":"999"}),10),error=>error.status===413);
  const oversize=streamRequest([enc.encode("x".repeat(160000)),enc.encode("x".repeat(160000))]);
  const before=calls.length;
  await rejection(()=>handleCloudPlaybooks(oversize,env,"/api/cloud/plays",deps),413,"play_too_large");
  assert.equal(calls.length,before);
  const ownerQueries=calls.filter(c=>c.method==="GET"&&["/rest/v1/botd_plays","/rest/v1/botd_playbooks","/rest/v1/botd_teams"].includes(c.path));
  assert.ok(ownerQueries.length>0&&ownerQueries.every(c=>new URLSearchParams(c.params).get("owner_id")==="eq."+uid),"Owner predicates must accompany RLS");
  console.log("Cloud playbook API tests passed: paid-only, owner JWT, metadata, CRUD, revisions, limits, bounded streaming and conflicting receipt.");
} finally {
  globalThis.fetch=originalFetch;
  fs.rmSync(temp,{force:true});
}
