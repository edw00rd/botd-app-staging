import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const app=fs.readFileSync(new URL("../private/app-v6.8.html.txt",import.meta.url),"utf8");
const uiVersion=app.match(/const V7_UI_VERSION="(7\.\d+\.\d+)"/)?.[1];
assert.ok(uiVersion,"Declared staging UI version missing");
assert.ok(!app.includes('id="builtinPlayList"'), 'Legacy template drawer must not return');
assert.ok(app.includes('function builtInPlays(){return []}'), 'Legacy templates must not be seeded');
const script=app.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,"Editable app script must exist");
new Function(script);
for(const marker of [
  `B.O.T.D. Hockey Playbook Studio V${uiVersion} Preview`,
  `V${uiVersion} Preview · staging`,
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
const saveStart=script.indexOf("async function v7CloudSave(asCopy,automatic=false){");
const saveEnd=script.indexOf("\nasync function v7CloudOpenPlay",saveStart);
assert.ok(saveStart>=0&&saveEnd>saveStart);
assert.ok(script.includes("function saveCurrentPlay(){return v7CloudSave(false)}"));
const runSave=async({fail=false,backup=true,existing=false,automatic=false,asCopy=false,pending=null,detached=false}={})=>{
  const events=[],local=[],calls=[];
  const c={v7DeviceMode:"edit",v7Draft:{conflict:false,lastSynced:null,lastCommitted:null,timer:0},clearTimeout:()=>{},setTimeout:()=>{},v7Cloud:{books:[],bookId:existing?"book":null,playId:existing?"id":null,revision:existing?3:0,committedVersion:existing?2:0,activeTitle:existing?"Drill":null,generation:0,busy:false,detachedAssociation:detached?{title:"Ricky Bobbys Drill"}:null},
    $:()=>({value:"drill"}),prompt:()=>"Test Drill",snapshotPlay:name=>({id:"local",name}),v7DraftSnapshot:name=>({play:{id:"local",name:name||"Test Drill"},kind:"drill",fingerprint:"test-fingerprint"}),v7StoreDraftRecovery:()=>{events.push("backup");return backup},v7ClearDraftRecovery:()=>events.push("clear"),v7PersistDraftContext:()=>true,v7ReadPendingSave:()=>pending,v7WritePendingSave:op=>{pending=JSON.parse(JSON.stringify(op));return true},v7ClearPendingSave:()=>{pending=null;return true},v7RequestId:()=>"55555555-5555-4555-8555-555555555555",v7DraftStatus:x=>events.push(x),v7ObserveDraft:()=>{},userPlays:local,renderPlaybook:()=>{},
    v7SaveRecovery:()=>{events.push("backup");return backup},v7ClearRecovery:()=>events.push("clear"),v7DownloadRecovery:()=>events.push("download"),
    v7SaveNotice:x=>events.push(x),v7CloudStatus:x=>events.push(x),v7CloudRefreshPlays:async()=>{},
    v7CloudApi:async(method,path,body)=>{calls.push({method,path,body});if(fail)throw new Error("offline");if(path==="/playbooks"&&method==="GET")return {playbooks:[]};if(path==="/playbooks")return {playbook:{id:"book",name:"My Playbook"}};return {play:{play_id:"id",revision:existing?4:1,committed_version:existing?(automatic?2:3):1}}}};
  const ok=await vm.runInNewContext(script.slice(saveStart,saveEnd)+"\nv7CloudSave("+asCopy+","+automatic+");",c,{timeout:1000});return {ok,events,local,calls,c,pending};
};
const fresh=await runSave();assert.equal(fresh.ok,true);assert.deepEqual(fresh.calls.map(x=>x.method+":"+x.path),["GET:/playbooks","POST:/playbooks","POST:/plays"]);assert.equal(fresh.events[0],"backup");assert.ok(fresh.events.some(x=>x.startsWith("Saved to Cloud:")));assert.ok(fresh.events.includes("clear"));
const changed=await runSave({existing:true});assert.equal(changed.calls[0].method,"PUT");assert.equal(changed.calls[0].body.expectedRevision,3);
const offline=await runSave({fail:true});assert.equal(offline.ok,false);assert.equal(offline.local.length,1);assert.ok(!offline.events.includes("clear"));assert.ok(offline.events.some(x=>x.startsWith("Saved locally only")));assert.equal(fresh.calls.at(-1).body.requestId,"55555555-5555-4555-8555-555555555555");
const full=await runSave({fail:true,backup:false});assert.ok(full.events.includes("download"));assert.ok(!full.events.some(x=>x.startsWith("Saved to Cloud:")));
const autosaved=await runSave({existing:true,automatic:true});assert.equal(autosaved.calls[0].body.commit,false);assert.equal(autosaved.c.v7Cloud.committedVersion,2);assert.ok(autosaved.events.includes("Draft saved"));assert.equal(changed.calls[0].body.commit,true);
const copied=await runSave({existing:true,asCopy:true});assert.equal(copied.calls[0].body.sourcePlayId,"id");assert.equal(copied.calls[0].body.sourceVersionNumber,2);
const resumedSave=await runSave({automatic:true,pending:offline.pending});assert.equal(resumedSave.ok,true);assert.equal(resumedSave.calls.at(-1).body.requestId,offline.pending.id);assert.deepEqual(resumedSave.calls.at(-1).body.content,offline.pending.snapshot.play);assert.equal(resumedSave.pending,null);
console.log("Unified Save Play recovery, persistent request retry, draft autosave and version lineage tests passed.");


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
const empty={rosters:{A:[],B:[]}};assert.throws(()=>c.v7BindPlay(neutral,empty),/needs 2 skaters, has 0/);assert.equal(empty.rosters.A.length,0);
const short={rosters:{A:[receiver.rosters.A[0]],B:[]}};assert.throws(()=>c.v7BindPlay(neutral,short),/needs 2 skaters, has 1/);assert.equal(short.rosters.A.length,1);
const five={actorSlots:Array.from({length:5},(_,i)=>({id:"A_actor_"+(i+1),teamId:"A",role:"skater",position:"C",line:1})),onIce:Object.fromEntries(Array.from({length:5},(_,i)=>["A_actor_"+(i+1),{x:i,y:0}]))};const three={rosters:{A:Array.from({length:3},(_,i)=>({id:"A_"+(i+1),teamId:"A",role:"skater",position:"C",line:1})),B:[]}};assert.throws(()=>c.v7BindPlay(five,three),/needs 5 skaters, has 3/);assert.equal(three.rosters.A.length,3);
console.log("Team-neutral play serialization and recipient role mapping passed.");

// Exercise real account-sync functions with a controlled timer and mock API.
const profileStart=script.indexOf("const v7TeamProfile={revision:null,busy:false,ready:false"),profileEnd=script.indexOf("\nfunction v7CloudInstall(){",profileStart);
assert.ok(profileStart>=0&&profileEnd>profileStart);
async function profileHarness(initial,remote,baseline=null){
 const local=new Map();if(baseline!==null)local.set("acct.teamProfileBaseline",JSON.stringify(baseline));
 let pending=null,applied=[],requests=[],data=clone(initial);
 const context={v7DeviceMode:"edit",ACCOUNT_STORAGE_NAMESPACE:"acct",localStorage:{getItem:k=>local.get(k)||null,setItem:(k,v)=>local.set(k,v)},clearTimeout:()=>{pending=null},setTimeout:fn=>{pending=fn;return 1},$ :()=>null,v7PortableRoster:clone,confirm:()=>true,state:{teams:data.teams,rosters:data.rosters},v7CloudApi:async(method,path,body)=>{requests.push({method,path,body});return method==="GET"?{profile:remote}:{revision:body.expectedRevision+1}}};
 const env={...context,applied};vm.runInNewContext(script.slice(profileStart,profileEnd)+"\nthis.sync=v7TeamProfile;this.v7ApplyTeamProfile=function(p){state.teams=p.teams;state.rosters=p.rosters;applied.push(p)}",env,{timeout:1000});
 await env.v7LoadTeamProfile(false);
 if(pending)await env.v7SaveTeamProfile();
 return {env,requests,applied,local};
}
const profileA={teams:[{id:"A",name:"DAWGS"},{id:"B",name:"FLAMINGOS"}],rosters:{A:[],B:[]}};
const profileB={...clone(profileA),teams:[{id:"A",name:"Custom"},{id:"B",name:"FLAMINGOS"}]};
const initialProfile=await profileHarness(profileA,null);assert.equal(initialProfile.requests[1].method,"PUT");assert.equal(initialProfile.requests[1].body.expectedRevision,0);
const existingProfile=await profileHarness(profileA,{profile:profileB,revision:4});assert.equal(existingProfile.applied[0].teams[0].name,"Custom");assert.equal(existingProfile.requests.length,1);
const pendingProfile=await profileHarness(profileB,{profile:profileA,revision:4},profileA);assert.equal(pendingProfile.requests[1].body.expectedRevision,4);
const other={...clone(profileA),teams:[{id:"A",name:"Other device"},{id:"B",name:"FLAMINGOS"}]};const conflict=await profileHarness(profileB,{profile:other,revision:5},profileA);assert.equal(conflict.env.sync.blocked,true);assert.equal(conflict.requests.length,1);
console.log("Account team profile initialization, restore, pending sync and conflict checks passed.");

// Restore a matching active association after a reload; read before clean resets storage.
const draftStart=script.indexOf("function v7StartDraftEngine(){"),draftEnd=script.indexOf("\nasync function v7CloudApi",draftStart);
assert.ok(draftStart>=0&&draftEnd>draftStart);
const association={id:"44444444-4444-4444-8444-444444444444",revision:8,version:3,title:"Draft",bookId:"book",kind:"drill",fingerprint:"matching",synced:false,committed:false,recoveryId:"recovery",conflict:false};
let storedAssociation=JSON.stringify(association),resumed=false;
const resumeContext={v7Draft:{},v7Cloud:{},v7DeviceMode:"edit",localStorage:{getItem:()=>storedAssociation},v7DraftKey:()=>"draft",v7DraftMarkClean:()=>{storedAssociation=null},$:()=>({value:"drill"}),v7DraftSnapshot:()=>({fingerprint:"matching"}),v7DraftStatus:()=>{},v7PersistDraftContext:()=>{},v7ReadPendingSave:()=>null,v7ObserveDraft:()=>{resumed=true},console};
vm.runInNewContext(script.slice(draftStart,draftEnd)+"\nv7StartDraftEngine();",resumeContext,{timeout:1000});
assert.equal(resumeContext.v7Cloud.revision,8);assert.equal(resumeContext.v7Cloud.committedVersion,3);assert.equal(resumed,true);
console.log("Matching local draft association recovery passed.");

 
// The shell must keep a verified workspace visible through transient transport loss,
// but never reinterpret a server denial or a first-time connection failure as authorization.
const shellSource=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
const checkStart=shellSource.indexOf('async function checkDevice(');
const checkEnd=shellSource.indexOf('    deviceEl("devicesButton").addEventListener',checkStart);
assert.ok(checkStart>=0&&checkEnd>checkStart);
async function checkDeviceHarness({active=true,loaded=true,ready=true,error=null,response=null,action="status",open=false,allowOffline=true}={}){
  const button={},detail={},frame={style:{visibility:"visible"}},commands=[];
  const context={account:{user:{id:"owner"},entitlement:{active:true}},deviceState:active?{active:true,editing:true}:null,loadedAppAccountId:loaded?"owner":null,editorReady:ready,deviceBusy:false,deviceRequest:0,checkpointRetained:false,checkpointEditor:()=>true,renderCheckpointNotice:()=>{},showOnly:()=>{},unloadProtectedApp:()=>true,elements:{appFrame:frame},deviceClass:()=>"desktop",document:{body:{dataset:{}}},deviceDialog:{open:false,close(){}},api:async()=>{if(error)throw error;return response},setEditorReady:()=>{},postEditorCommand:(type,body)=>commands.push({type,body}),renderDevices:()=>{},deviceEl:id=>id==="devicesButton"?button:detail,TypeError};
  await vm.runInNewContext(shellSource.slice(checkStart,checkEnd)+"\ncheckDevice("+JSON.stringify(action)+",null,"+open+","+allowOffline+");",context,{timeout:1000});
  return {context,button,frame,commands};
}
const transport=()=>new TypeError("Failed to fetch");
const lost=await checkDeviceHarness({error:transport()});
assert.equal(lost.context.deviceState.active,true);assert.equal(lost.frame.style.visibility,"visible");assert.equal(lost.commands.length,0);assert.equal(lost.button.textContent,"Devices · Offline");
for(const options of [{active:false},{loaded:false},{ready:false},{action:"edit"},{allowOffline:false}]){
 const denied=await checkDeviceHarness({...options,error:transport()});assert.equal(denied.context.deviceState.active,false);assert.equal(denied.frame.style.visibility,"hidden");assert.equal(denied.commands[0].body.mode,"blocked");
}
const forbidden=await checkDeviceHarness({error:Object.assign(new Error("revoked"),{status:403})});assert.equal(forbidden.frame.style.visibility,"hidden");
const revoked=await checkDeviceHarness({response:{active:false,editing:false}});assert.equal(revoked.commands[0].body.mode,"blocked");
const restored=await checkDeviceHarness({response:{active:true,editing:false}});assert.equal(restored.commands[0].body.mode,"view");assert.equal(restored.button.title,"");
console.log("Offline shell transport-loss, fail-closed authorization and reconnect tests passed.");

// AT-001: the live dialog must stay open when the heartbeat refreshes its contents.
// AT-002: a phone never offers takeover or revoke controls.
const renderStart=shellSource.indexOf("function renderDevices(");
const renderEnd=shellSource.indexOf("async function checkDevice(",renderStart);
assert.ok(renderStart>=0&&renderEnd>renderStart);
function deviceDialogHarness(category,active,editing,initialOpen=true){
 const nodes=new Map();
 const node=()=>({hidden:false,dataset:{},children:[],append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},addEventListener(){}});
 const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)};
 let closes=0;
 const dialog={open:initialOpen,dataset:{},showModal(){this.open=true},close(){this.open=false;closes++}};
 const context={deviceState:{category,active,editing,devices:[{category:"computer",current:false,editing:true},{category,current:true,editing}]},deviceDialog:dialog,deviceEl:get,document:{createElement:node}};
 vm.runInNewContext(shellSource.slice(renderStart,renderEnd)+"\nrenderDevices(false);",context,{timeout:1000});
 return {nodes,dialog,closes};
}
const phoneDialog=deviceDialogHarness("phone",true,false);
assert.equal(phoneDialog.dialog.open,true);
assert.equal(phoneDialog.closes,0);
assert.equal(phoneDialog.nodes.get("deviceEdit").hidden,true);
assert.equal(phoneDialog.nodes.get("deviceList").children[0].children.length,1);
const tabletDialog=deviceDialogHarness("tablet",true,false);
assert.equal(tabletDialog.dialog.open,true);
assert.equal(tabletDialog.nodes.get("deviceEdit").hidden,false);
assert.equal(tabletDialog.nodes.get("deviceList").children[0].children.length,2);
const phoneMode=await checkDeviceHarness({response:{active:true,editing:false,category:"phone"}});
assert.equal(phoneMode.commands[0].body.mode,"view");
assert.equal(phoneMode.commands[0].body.category,"phone");
assert.equal(phoneMode.context.document.body.dataset.botdDeviceCategory,"phone");
assert.ok(app.includes('if(v7DeviceCategory==="phone"&&mode==="edit")mode="view";'));
assert.ok(app.includes('id="v733PhonePlayback"'));
console.log("AT-001 heartbeat dialog persistence and AT-002 phone playback restrictions passed.");

// AT-003: unsupported native fullscreen must expand the app viewport and toggle back.
const focusStart=shellSource.indexOf("function fullscreenIsActive()");
const focusEnd=shellSource.indexOf("function unloadProtectedApp()",focusStart);
const focusAttrs={},focusButton={setAttribute(k,v){focusAttrs[k]=v}};
const focusDocument={body:{dataset:{}},fullscreenElement:null,fullscreenEnabled:false,documentElement:{}};
const focusContext={fullscreenFallback:false,deviceState:{category:"phone"},navigator:{userAgent:"iPhone"},document:focusDocument,elements:{fullscreenButton:focusButton},postEditorCommand(){}};
vm.runInNewContext(shellSource.slice(focusStart,focusEnd),focusContext);
await vm.runInNewContext("toggleApplicationFullscreen()",focusContext);
assert.equal(focusDocument.body.dataset.botdFocus,"true");assert.equal(focusAttrs["aria-pressed"],"true");
await vm.runInNewContext("toggleApplicationFullscreen()",focusContext);
assert.equal(focusDocument.body.dataset.botdFocus,"false");assert.equal(focusAttrs["aria-pressed"],"false");
// AT-004: both read-only choice selectors exist outside the timeline and are populated from state.
assert.ok(app.indexOf('id="v734PhoneTake"')<app.indexOf('id="timelineDock"'));
assert.ok(app.includes('[$("#timelineTakeSelect"),$("#v734PhoneTake")]'));
assert.ok(app.includes('[select,$("#v734PhoneVariation")]'));
assert.ok(app.includes('#v734PhoneVariation,#v734PhoneTake,#timelineToggleBtn'));
assert.ok(app.includes('stopPlayback();state.timeline.activeTakeId=event.target.value;ui.playhead=0;renderAll();'));
console.log("AT-003 phone focus and AT-004 read-only playback choices passed.");

// AT-005: staging footer is reserved outside the iframe, even during focus mode.
assert.ok(shellSource.includes('body[data-botd-environment="staging"] .app-view{bottom:var(--botd-staging-banner-height)!important}'));
assert.ok(app.includes('body[data-botd-embedded="true"] #botdStagingBanner{display:none!important}'));
assert.ok(app.includes('document.body.dataset.botdEmbedded="true"'));
assert.ok(app.includes('--timeline-h:0px;--toolbar-h:60px'));
assert.ok(app.includes('--toolbar-h:96px'));
console.log("AT-005 staging footer and phone toolbar layout contracts passed.");

 // Workspace recovery is not a saved play and may not enter bulk library import/export.
 {
   const start=script.indexOf("function v739RecoveryOnly("),end=script.indexOf("function v7SaveRecovery(",start);
   assert.ok(start>=0&&end>start);
   const isRecovery=new Function(script.slice(start,end)+";return v739RecoveryOnly;")();
   for(const item of [{id:"draft_old",name:"Named backup"},{id:"userplay_old",name:"Untitled workspace"},{id:"userplay_2",name:"Editing session recovery"},{id:"x",name:"Recovered workspace"},{id:"x",name:""},{id:"x",name:"Pass drill",recoveryOnly:true}])assert.equal(isRecovery(item),true);
   assert.equal(isRecovery({id:"userplay_named",name:"Ricky Bobbys Drill"}),false);
   assert.ok(script.includes('details.id="v739RecoveryDetails"'));
   assert.ok(script.includes('if(v739RecoveryOnly(play))continue;'));
   assert.ok(script.includes('plays:userPlays.filter(play=>!v739RecoveryOnly(play)).map('));
   assert.ok(script.includes('if(!v7ClearRecovery(play))'));
   assert.ok(script.includes('Enter a meaningful name before saving this play or drill.'));
   console.log("Recovery isolation, meaningful naming and discard safeguards passed.");
 }

 // Library metadata and the current workspace identity must not depend on opening each play.
 {
   const start=script.indexOf("function v740FormatCardCounts("),end=script.indexOf("function v7CloudRender(",start);
   const format=new Function(script.slice(start,end)+";return v740FormatCardCounts;")();
   assert.equal(format({options:3,routes_min:1,routes_max:1}),"3 play options + 1 puck route");
   assert.equal(format({options:1,routes_min:2,routes_max:2}),"1 play option + 2 puck routes");
   assert.equal(format({options:3,routes_min:1,routes_max:3}),"3 play options + 1–3 puck routes per option");
   assert.equal(format(null),"Options and routes unavailable");
   const begin=script.indexOf("function v740WorkspaceIdentity("),stop=script.indexOf("function v7DraftStatus(",begin);
   const cloud={playId:null,activeTitle:null,displayContext:null,committedVersion:0};
   const identity=new Function("v7Cloud","$",script.slice(begin,stop)+";return v740WorkspaceIdentity();");
   const label=()=>identity(cloud,()=>({value:"drill"}));
   assert.equal(label().title,"New workspace");assert.equal(label().meta,"Not saved");
   cloud.playId="id";cloud.activeTitle="Ricky Bobbys Drill";cloud.committedVersion=1;
   assert.equal(label().title,"Ricky Bobbys Drill");assert.equal(label().meta,"Drill · Version 1");
   cloud.committedVersion=2;assert.equal(label().meta,"Drill · Version 2");
   cloud.playId=null;cloud.displayContext={title:"Earlier drill",meta:"Drill · Version 1 · Preview"};
   assert.equal(label().meta,"Drill · Version 1 · Preview");
   const shell=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
   assert.ok(shell.includes('id="shellWorkspaceTitle"'));assert.ok(shell.includes("setWorkspaceIdentity(payload.workspace)"));
   assert.ok(script.includes('workspace:v740WorkspaceIdentity()'));
   console.log("Playbook option/route summaries and workspace identity passed.");
 }

{
  assert.ok(app.includes('id="savePlayTopBtn">Save</button>'));
  assert.ok(app.includes('id="v7CloudSave">Save</button>'));
  assert.ok(app.includes('<label for="v7CloudKind">Content type (Play or Drill)</label>'));
  assert.ok(app.includes('<option value="play">Play</option><option value="drill">Drill</option>'));
  const shell=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
  assert.ok(shell.includes('id="shellSaveButton" class="btn small" type="button" disabled><span class="full-label">Save</span>'));
  console.log("Generic save labels and explicit content type passed.");
}

{
  const detachedSave=await runSave({detached:true});
  assert.equal(detachedSave.ok,false);assert.equal(detachedSave.calls.length,0);
  const detachedCopy=await runSave({detached:true,asCopy:true});
  assert.equal(detachedCopy.ok,true);assert.equal(detachedCopy.calls.at(-1).method,"POST");
  const saved={...association,title:"Ricky Bobbys Drill",version:2,revision:2,synced:true,committed:true};
  const restart=(atomic,record,mode="edit")=>{
    const c={...resumeContext,v7Cloud:{},v7Draft:{},v7DeviceMode:mode,localStorage:{getItem:()=>JSON.stringify(saved)},v742RestoredAssociation:atomic?record:undefined,v7DraftMarkClean:()=>{},v7DraftSnapshot:()=>({fingerprint:"normalized-differently"}),v7PersistDraftContext:()=>true,v7ObserveDraft:()=>{}};
    vm.runInNewContext(script.slice(draftStart,draftEnd)+"\nv7StartDraftEngine();",c,{timeout:1000});return c;
  };
  const restored=restart(true,saved);
  assert.equal(restored.v7Cloud.playId,saved.id);assert.equal(restored.v7Cloud.activeTitle,"Ricky Bobbys Drill");assert.equal(restored.v7Cloud.committedVersion,2);
  assert.equal(restored.v7Draft.lastSynced,"normalized-differently");
  assert.equal(restart(true,saved,"view").v7Cloud.playId,saved.id);
  const legacy=restart(false,null);
  assert.equal(legacy.v7Cloud.playId,undefined);assert.equal(legacy.v7Cloud.detachedAssociation.id,saved.id);assert.match(legacy.v7Cloud.displayContext.meta,/Reopen to reconnect/);
  assert.equal(restart(true,{...saved,detached:true}).v7Cloud.playId,undefined);
  assert.equal(restart(true,null).v7Cloud.playId,undefined);
  const ps=script.indexOf("function v7PersistDraftContext("),pe=script.indexOf("function v7StoreDraftRecovery(",ps);
  const data=new Map();const persist={v7Draft:{started:true,lastSynced:"f",lastCommitted:"f"},v7DeviceMode:"edit",v7Cloud:{playId:saved.id,revision:2,committedVersion:2,activeTitle:saved.title},state:{board:"ricky"},SESSION_KEY:"session",v7DraftKey:()=>"legacy",$:()=>({value:"drill"}),localStorage:{setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)},console};
  vm.runInNewContext(script.slice(ps,pe)+"\nv7PersistDraftContext('f');",persist,{timeout:1000});
  const stored=JSON.parse(data.get("session"));assert.equal(stored.board,"ricky");assert.equal(stored.__botdWorkspace.id,saved.id);assert.equal(stored.__botdWorkspace.version,2);
  console.log("Atomic workspace identity restoration, legacy mismatch protection and explicit copy tests passed.");
}
