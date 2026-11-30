import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const app=fs.readFileSync(new URL("../private/app-v6.8.html.txt",import.meta.url),"utf8");
const script=app.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,"Editable app script must exist");
new Function(script);
for(const marker of [
  "B.O.T.D. Hockey Playbook Studio V7.1.30 Preview",
  "V7.1.30 Preview · staging",
 'id="v7CloudLibrary"','id="v7CloudBookSelect"','id="v7CloudNewBook"',
 'id="v7CloudSave"','id="v7CloudSaveCopy"','id="v7CloudImportLocal"',
 'id="v7CloudPlayList"','function v7CloudApi(','function v7CloudSave(',
 'function v7CloudOpenPlay(','function v7CloudImportLocal(',
 'function v7CloudResetActive(','v7CloudInstall();',
 'credentials:"same-origin"','expectedRevision:expectedRevision',
 'Saved to Cloud:','Local originals were preserved.',
 'const SESSION_KEY=','const PLAYBOOK_KEY=',
])assert.ok(app.includes(marker),"Missing cloud editor component: "+marker);
assert.ok(app.includes('if(!confirm("Open this cloud play?'),"Opening remote play must warn about local draft");
assert.ok(!script.includes("sb_secret_"),"Client source must not contain service-role keys");
console.log("V7 cloud editor UI validation passed: syntax, controls, local save compatibility, conflicts.");

// This runtime test guards against a cloud installer exception that previously
// prevented all editor initialization (blank benches, tiny rink, dead controls).
const start=script.indexOf("function v7CloudInstall(){");
const end=script.indexOf("\nfunction setupMainEvents(){",start);
assert.ok(start>=0&&end>start,"Cloud installer function must be found");
const listeners=[];
const element=(name,tab)=>({dataset:{tab},addEventListener(type,callback){
  assert.equal(typeof callback,"function");
  listeners.push({name,type});
}});
const teamTab=element("team-tab","teams");
const playbookTab=element("playbook-tab","playbook");
const nodes=new Map([
  ["#v7CloudNewBook",element("new-book")],
  ["#v7CloudRefresh",element("refresh")],
  ["#v7CloudSave",element("save")],
  ["#v7CloudSaveCopy",element("save-copy")],
  ["#v7CloudImportLocal",element("import-local")],
  ["#v7CloudBookSelect",element("select-book")],
  ["#v7CloudPlayList",element("play-list")]
]);
const context={
  $:selector=>nodes.get(selector)||null,
  $$:selector=>selector===".tab-btn"?[teamTab,playbookTab]:[],
  v7SaveTeamProfile:()=>{},v7LoadTeamProfile:()=>{},v7RecoverLocalPlays:()=>{},v7CloudNewBook:()=>{},v7CloudRefreshBooks:()=>{},
  v7CloudSave:()=>{},v7CloudImportLocal:()=>{},
  v7CloudRefreshPlays:()=>{},v7CloudStatus:()=>{},
  v7CloudOpenPlay:()=>{},v7CloudResetActive:()=>{},
  v7CloudRender:()=>{},v7Cloud:{}
};
vm.runInNewContext(script.slice(start,end)+"\nv7CloudInstall();",context,{timeout:1000});
assert.ok(listeners.some(x=>x.name==="playbook-tab"&&x.type==="click"));
assert.ok(!listeners.some(x=>x.name==="team-tab"));
for(const name of ["new-book","save","save-copy","import-local","select-book","play-list"])
  assert.ok(listeners.some(x=>x.name===name),"Listener missing for "+name);
console.log("Cloud editor startup runtime smoke passed.");

// Unified save must acknowledge the server and preserve an independent recovery copy on failure.
const saveStart=script.indexOf("async function v7CloudSave(asCopy){");
const saveEnd=script.indexOf("\nasync function v7CloudOpenPlay",saveStart);
assert.ok(saveStart>=0&&saveEnd>saveStart);
assert.ok(script.includes("function saveCurrentPlay(){return v7CloudSave(false)}"));
const runSave=async({fail=false,backup=true,existing=false}={})=>{
  const events=[],local=[],calls=[];
  const c={v7Cloud:{books:[],bookId:existing?"book":null,playId:existing?"id":null,revision:existing?3:0,activeTitle:existing?"Drill":null,generation:0,busy:false},
    $:()=>({value:"drill"}),prompt:()=>"Test Drill",snapshotPlay:name=>({id:"local",name}),userPlays:local,renderPlaybook:()=>{},
    v7SaveRecovery:()=>{events.push("backup");return backup},v7ClearRecovery:()=>events.push("clear"),v7DownloadRecovery:()=>events.push("download"),
    v7SaveNotice:x=>events.push(x),v7CloudStatus:x=>events.push(x),v7CloudRefreshPlays:async()=>{},
    v7CloudApi:async(method,path,body)=>{calls.push({method,path,body});if(fail)throw new Error("offline");if(path==="/playbooks"&&method==="GET")return {playbooks:[]};if(path==="/playbooks")return {playbook:{id:"book",name:"My Playbook"}};return {play:{play_id:"id",revision:existing?4:1}}}};
  const ok=await vm.runInNewContext(script.slice(saveStart,saveEnd)+"\nv7CloudSave(false);",c,{timeout:1000});return {ok,events,local,calls,c};
};
const fresh=await runSave();assert.equal(fresh.ok,true);assert.deepEqual(fresh.calls.map(x=>x.method+":"+x.path),["GET:/playbooks","POST:/playbooks","POST:/plays"]);assert.equal(fresh.events[0],"backup");assert.ok(fresh.events.some(x=>x.startsWith("Saved to Cloud:")));assert.ok(fresh.events.includes("clear"));
const changed=await runSave({existing:true});assert.equal(changed.calls[0].method,"PUT");assert.equal(changed.calls[0].body.expectedRevision,3);
const offline=await runSave({fail:true});assert.equal(offline.ok,false);assert.equal(offline.local.length,1);assert.ok(!offline.events.includes("clear"));assert.ok(offline.events.some(x=>x.startsWith("Saved locally only")));
const full=await runSave({fail:true,backup:false});assert.ok(full.events.includes("download"));assert.ok(!full.events.some(x=>x.startsWith("Saved to Cloud:")));
console.log("Unified Save Play recovery and cloud confirmation tests passed.");


// Play JSON is team-neutral; bind role slots to the recipient's own roster.
const startActors=script.indexOf("function v7ActorRefs(value,known){"),endActors=script.indexOf("\nfunction loadPlay(play){",startActors);
assert.ok(startActors>=0&&endActors>startActors);
const clone=v=>JSON.parse(JSON.stringify(v));let seq=0;
const c={deepClone:clone,uid:prefix=>prefix+"_"+(++seq)};
vm.runInNewContext(script.slice(startActors,endActors),c,{timeout:1000});
const creator={teams:[{name:"Creator private name",numberOverride:"#FFFF00"}],rosters:{A:[{id:"A_player_custom",teamId:"A",role:"skater",position:"LW",line:1,name:"Private player",number:"42",numberOverride:"#FFFF00"},{id:"A_2",teamId:"A",role:"skater",position:"C",line:1}],B:[]}};
const play={name:"Tactical drill",teams:creator.teams,rosters:creator.rosters,onIce:{A_player_custom:{x:1,y:2},A_2:{x:3,y:4}},timeline:{movements:[{playerId:"A_player_custom"}],puckTakes:[{events:[{type:"pass",targetId:"A_2"}]}]},variations:[{onIce:{A_player_custom:{x:1,y:2}},timeline:{movements:[{playerId:"A_player_custom"}]}}],additionalPucks:[{id:"puck_extra",holder:"A_2"}]};
const neutral=clone(c.v7NeutralPlay(play,creator));
assert.equal(neutral.teams,undefined);assert.equal(neutral.rosters,undefined);
assert.ok(!JSON.stringify(neutral).includes("Private player"));assert.ok(!JSON.stringify(neutral).includes("#FFFF00"));
assert.equal(neutral.timeline.movements[0].playerId,"A_actor_1");assert.equal(neutral.timeline.puckTakes[0].events[0].targetId,"A_actor_2");
assert.equal(neutral.actorSlots[0].position,"LW");
const receiver={teams:[{id:"A",name:"Receiving team",numberOverride:"#000000"}],rosters:{A:[{id:"A_player_receiver",teamId:"A",role:"skater",position:"LW",line:1,name:"Own player",number:"17",numberOverride:"#000000"},{id:"A_9",teamId:"A",role:"skater",position:"C",line:1}],B:[]}};
const bound=clone(c.v7BindPlay(neutral,receiver));assert.equal(bound.timeline.movements[0].playerId,"A_player_receiver");assert.equal(bound.timeline.puckTakes[0].events[0].targetId,"A_9");assert.equal(bound.additionalPucks[0].holder,"A_9");assert.ok(bound.variations[0].onIce.A_player_receiver);
assert.equal(receiver.rosters.A[0].numberOverride,"#000000");assert.equal(receiver.rosters.A[0].name,"Own player");
const legacy=clone(c.v7BindPlay(play,receiver));assert.equal(legacy.timeline.movements[0].playerId,"A_player_receiver");
const empty={rosters:{A:[],B:[]}};const fallback=clone(c.v7BindPlay(neutral,empty));assert.equal(empty.rosters.A.length,2);assert.ok(empty.rosters.A.every(p=>p.botdTemporaryActor));assert.ok(fallback.onIce[empty.rosters.A[0].id]);
console.log("Team-neutral play serialization and recipient role mapping passed.");
