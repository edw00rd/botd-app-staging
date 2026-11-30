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
  v7RecoverLocalPlays:()=>{},v7CloudNewBook:()=>{},v7CloudRefreshBooks:()=>{},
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

// A saved play must carry the team/roster appearance to a different browser.
const rosterStart=script.indexOf("function v7PortableRoster(source){");
const rosterEnd=script.indexOf("\nfunction loadPlay(play){",rosterStart);
assert.ok(rosterStart>=0&&rosterEnd>rosterStart);
const serializerStart=script.indexOf("function snapshotPlay(name){");
const serializerEnd=script.indexOf("\nconst BUILTINS=",serializerStart);
const loadStart=rosterEnd+1,loadEnd=serializerStart;
const teams=[{id:"A",name:"Black",primary:"#111111",trim:"#FFFFFF",attack:"right",numberOverride:"#FFFF00"},{id:"B",name:"Yellow",primary:"#FFFF00",trim:"#111111",attack:"left",numberOverride:"#000000"}];
const rosters={A:[{id:"custom_A",name:"Coach",role:"coach",number:"7",primaryOverride:"#FF0000",numberOverride:"#123456"},{id:"A_1",name:"Skater",role:"skater",number:"42",position:"LW",numberOverride:null}],B:[{id:"B_1",name:"Other",role:"skater",number:"8",position:"RW",numberOverride:"#ABCDEF"}]};
const source={teams,rosters,view:"whole",timeline:{duration:12,movements:[],puckTakes:[]},onIce:{custom_A:{x:10,y:20}},puckStart:{x:50,y:60},drawings:[],variations:[],activeVariationId:null};
const clone=v=>JSON.parse(JSON.stringify(v));
const destination={teams:clone(teams).map(t=>({...t,numberOverride:"#FFFFFF"})),rosters:{A:[],B:[]},view:"whole"};
const setup={TEAM_DEFAULTS:clone(teams),state:source,syncActiveVariation:()=>{},uid:()=>"test",APP_VERSION:"6.8.2",deepClone:clone,v7CloudResetActive:()=>{},pushHistory:()=>{},stopPlayback:()=>{},normalizeTimelineData:v=>v,captureVariationFromStateLike:()=>({}),ui:{},renderAll:()=>{},scheduleSave:()=>{},toast:()=>{}};
vm.runInNewContext(script.slice(rosterStart,rosterEnd)+"\n"+script.slice(loadStart,loadEnd)+"\n"+script.slice(serializerStart,serializerEnd),setup,{timeout:1000});
const serialized=clone(setup.snapshotPlay("Color test"));
assert.equal(serialized.teams[0].numberOverride,"#FFFF00");assert.equal(serialized.teams[1].numberOverride,"#000000");
assert.equal(serialized.rosters.B[0].numberOverride,"#ABCDEF");assert.equal(serialized.rosters.A[0].number,"");
assert.equal(serialized.rosters.A[1].numberOverride,null);assert.equal(serialized.rosters.A[1].number,"42");
setup.state=destination;setup.loadPlay(serialized);
assert.equal(destination.teams[0].numberOverride,"#FFFF00");assert.equal(destination.teams[1].numberOverride,"#000000");
assert.equal(destination.rosters.B[0].numberOverride,"#ABCDEF");assert.equal(destination.rosters.A[0].id,"custom_A");
const legacy=clone(serialized);delete legacy.teams;delete legacy.rosters;const retained=destination.rosters;setup.loadPlay(legacy);assert.equal(destination.rosters,retained);
assert.throws(()=>setup.v7PortableRoster({...source,rosters:{A:[{id:'bad" id'}],B:[]}}),/invalid or duplicate/);
console.log("Cross-device team and roster appearance round trip passed.");
