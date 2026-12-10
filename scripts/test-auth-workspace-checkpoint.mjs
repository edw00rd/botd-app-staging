// Copyright © 2026 FENRIR LLC. All rights reserved.
// Exercise actual extracted editor/shell functions with synthetic storage and
// DOM fixtures. No real account data, browser, network or credentials.
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const editor=fs.readFileSync(new URL("../private/app-v6.8.html.txt",import.meta.url),"utf8");
const shell=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
function extract(source,start,end){
    const a=source.indexOf(start),b=source.indexOf(end,a);
    assert.ok(a>=0&&b>a,start);
    return source.slice(a,b);
}
const checkpoint=extract(editor,"function v7CheckpointWorkspace(","// Same-origin synchronous handoff");
const persist=extract(editor,"function v7PersistDraftContext(","function v7StoreDraftRecovery(");
const cloud=extract(editor,"async function v7CloudApi(","function v740FormatCardCounts(");
const account="fixture-account";
function fixture(fail=false,mode="edit"){
    const records=new Map([["pending",JSON.stringify({id:"same-request-id",snapshot:{fingerprint:"prior"}})]]);
    const events=[];
    let failure=fail;
    const c={
        BOTD_ACCOUNT_ID:account,v7DeviceMode:mode,v7CheckpointPending:false,v7AuthorityEpoch:0,
        v7Draft:{started:true,timer:1,baseline:"old",lastSynced:"old",lastCommitted:"old",recoveryId:"draft-original",conflict:false},
        v7TeamProfile:{timer:2},v7Cloud:{playId:"play-original",revision:7,committedVersion:3,activeTitle:"Ricky Bobbys",bookId:"book-original"},
        document:{body:{dataset:{}}},state:{playbookName:"Fixture",playbookLogo:null,teams:[{name:"Team changes"}],timeline:{movements:[{x:42}]},variations:[{id:"option"}]},
        userPlays:[{id:"local-original"}],SESSION_KEY:"account.session",PLAYBOOK_KEY:"account.library",
        v7DraftKey:()=>"account.association", $:()=>({value:"drill"}),
        clearTimeout:id=>events.push("cancel:"+id),stopPlayback:()=>events.push("stop"),
        v7DraftSnapshot:()=>({play:{name:"Ricky Bobbys"},fingerprint:"new"}),
        v7StoreDraftRecovery:s=>{events.push("backup");records.set("account.recovery",JSON.stringify(s));return !failure},
        v7DraftStatus:(label)=>events.push(label),
        console:{warn:()=>{}},localStorage:{
            setItem:(k,v)=>{if(failure)throw Error("Quota");records.set(k,v)},
            removeItem:k=>records.delete(k)
        },
        fetch:async()=>{throw Error("Unexpected network")}
    };
    vm.createContext(c);
    vm.runInContext(persist+"\n"+checkpoint+"\n"+cloud,c);
    return {c,records,events,allowStorage:()=>{failure=false}};
}
let checks=0;
function test(name,fn){fn();checks++;console.log("PASS "+name);}
const f=fixture();
test("checkpoint preserves board, named association, roster and local library",()=>{
    assert.equal(f.c.v7CheckpointWorkspace(account).ok,true);
    const saved=JSON.parse(f.records.get("account.session"));
    assert.equal(saved.__botdWorkspace.id,"play-original");
    assert.equal(saved.__botdWorkspace.title,"Ricky Bobbys");
    assert.equal(saved.__botdWorkspace.revision,7);
    assert.equal(saved.__botdWorkspace.version,3);
    assert.equal(saved.__botdWorkspace.synced,false);
    assert.equal(saved.timeline.movements[0].x,42);
    assert.equal(saved.teams[0].name,"Team changes");
    assert.equal(JSON.parse(f.records.get("account.library")).plays[0].id,"local-original");
});
test("pending request retained exactly; timers stopped",()=>{
    assert.equal(f.records.get("pending"),JSON.stringify({id:"same-request-id",snapshot:{fingerprint:"prior"}}));
    assert.equal(f.c.v7DeviceMode,"blocked");assert.equal(f.c.v7Draft.timer,0);assert.equal(f.c.v7TeamProfile.timer,0);
    assert.ok(f.events.includes("cancel:1")&&f.events.includes("cancel:2"));
});
test("unnamed workspace still gets local state and recovery",()=>{
    const x=fixture();x.c.v7Cloud.playId=null;
    assert.equal(x.c.v7CheckpointWorkspace(account).ok,true);
    assert.equal(JSON.parse(x.records.get("account.session")).__botdWorkspace,null);
    assert.ok(x.records.has("account.recovery"));
});
test("foreign account cannot checkpoint",()=>{
    const x=fixture();assert.equal(x.c.v7CheckpointWorkspace("different").ok,false);
    assert.equal(x.c.v7DeviceMode,"edit");assert.ok(!x.records.has("account.session"));
});
test("view mode cannot overwrite editable local state",()=>{
    const x=fixture(false,"view");assert.equal(x.c.v7CheckpointWorkspace(account).skipped,true);
    assert.ok(!x.records.has("account.session"));
});
test("storage failure freezes frame; retry saves original context",()=>{
    const x=fixture(true);assert.equal(x.c.v7CheckpointWorkspace(account).ok,false);
    assert.equal(x.c.v7CheckpointPending,true);assert.equal(x.c.v7DeviceMode,"blocked");
    x.allowStorage();assert.equal(x.c.v7CheckpointWorkspace(account).ok,true);
    assert.equal(x.c.v7CheckpointPending,false);
    assert.equal(JSON.parse(x.records.get("account.session")).__botdWorkspace.id,"play-original");
});
await assert.rejects(f.c.v7CloudApi("PUT","/plays/example",{}),e=>e.code==="checkpoint_paused");checks++;
const x=fixture();let resolveFetch;
x.c.fetch=()=>new Promise(resolve=>{resolveFetch=resolve});
const inflight=x.c.v7CloudApi("PUT","/plays/example",{});
x.c.v7CheckpointWorkspace(account);
resolveFetch({ok:true,json:async()=>({ok:true,play:{revision:8}})});
await assert.rejects(inflight,e=>e.code==="checkpoint_paused");checks++;
assert.equal(JSON.parse(x.records.get("pending")).id,"same-request-id");checks++;
// Extract the actual shell teardown gate, not a simulated replacement.
const gate=extract(shell,"function checkpointEditor()","document.getElementById(\"checkpointRetry\").addEventListener");
function shellFixture(ok){
    const frame={style:{},contentWindow:{BOTDCheckpointWorkspace:id=>{assert.equal(id,account);return {ok}}},hasAttribute:()=>true,removeAttribute:()=>{frame.removed=true}};
    const node=()=>({classList:{toggle:()=>{}},textContent:""});
    const nodes=new Map();
    const c={loadedAppAccountId:account,editorReady:true,checkpointRetained:false,checkpointMessage:"",fullscreenFallback:false,elements:{appFrame:frame},
        setEditorReady:v=>{c.editorReady=v},syncFullscreenState:()=>{},document:{fullscreenElement:null,getElementById:id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)}}};
    vm.createContext(c);vm.runInContext(gate,c);return {c,frame};
}
test("successful checkpoint precedes iframe removal",()=>{const {c,frame}=shellFixture(true);assert.equal(c.unloadProtectedApp(),true);assert.equal(frame.removed,true);assert.equal(c.loadedAppAccountId,null);});
test("failed checkpoint prevents replacement and hides frame",()=>{const {c,frame}=shellFixture(false);assert.equal(c.unloadProtectedApp(),false);assert.equal(frame.removed,undefined);assert.equal(c.loadedAppAccountId,account);assert.equal(frame.style.visibility,"hidden");assert.equal(c.checkpointRetained,true);assert.equal(c.editorReady,false);});
console.log(checks+" auth workspace checkpoint checks passed.");
