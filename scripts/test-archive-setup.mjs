import {unlock} from '../src/unlock.js';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const accountId=crypto.randomUUID(),sessionId=crypto.randomUUID();
const html=await unlock(accountId,sessionId).text();
for(const scenario of ['switch','existing','enroll','denied']){
 const nodes={},calls=[];
 const document={getElementById:id=>nodes[id]??={hidden:true,focus(){},replaceChildren(opt){this.value=opt.value}}};
 const location={replace(url){calls.push(url)}};
 const fetch=async(url,options)=>{
   const action=url.split('/').at(-1);
   calls.push(action);
   if(action==='status')return Response.json({ok:true,accountId,sessionId:scenario==='switch'?'wrong':sessionId,
       factors:scenario==='existing'?[{id:'demo'}]:[],canEnroll:true,enrollment_allowed:scenario!=='denied'});
   const body=JSON.parse(options.body);
   assert.equal(body.accountId,accountId);assert.equal(body.sessionId,sessionId);
   if(action==='enroll')return Response.json({ok:true,id:'demo',secret:'FAKE'});
   assert.equal(body.factorId,'demo');assert.equal(body.code,'123456');
   return Response.json({ok:true});
 };
 await vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document,location,fetch,addEventListener(){},setTimeout(){},Option:class{constructor(label,value){this.value=value}}});
 if(['switch','denied'].includes(scenario)){
   assert.match(nodes.msg.textContent,/stopped/);assert.deepEqual(calls,['status']);
 }else{
   if(scenario==='enroll'){await nodes.add.onclick();assert.equal(nodes.secret.textContent,'FAKE')}
   assert.equal(nodes.check.hidden,false);nodes.otp.value='123456';await nodes.verify.onclick();
   assert.equal(nodes.secret.textContent,'');assert.equal(calls.at(-1),'/saikujo/archive');
 }
 console.log('PASS simulated setup UI',scenario);
}
