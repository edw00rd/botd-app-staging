// The caller checks the staging owner. Only the existing Heimdall endpoints
// handle enrollment, challenges and session cookies. Nothing is persisted here.
export function unlock(owner,sid){
  if(![owner,sid].every(x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x)))return new Response(null,{status:403});
  return new Response(`<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'">
<title>Unlock Mímir · Staging</title>
<style>body{margin:0;background:radial-gradient(at top,#583923,#191613 76%);min-height:100vh;color:#342417;font:17px/1.55 system-ui;display:grid;place-items:center}main{width:min(82vw,440px);padding:clamp(20px,4vw,44px);background:#fff2d9;border-radius:22px}h1{font:40px Georgia;margin:.35em 0}small{letter-spacing:.14em;color:#775030}button,input,select{font:inherit;border-radius:9px;padding:12px;max-width:100%;box-sizing:border-box}button{background:#284e43;color:white;border:0;cursor:pointer}input,select{display:block;margin:10px 0}code{display:block;overflow-wrap:anywhere}a{color:#284e43}</style>
<main><small>HEIMDALL · STAGING</small><h1>Unlock Mímir</h1>
<p role=status id=msg>Checking your sign-in…</p>
<button id=add hidden>Set up authenticator</button>
<code id=secret></code>
<section hidden id=check><label id=choice>Authenticator<select id=factor></select></label>
<label>Six-digit code<input id=otp inputmode=numeric maxlength=6 autocomplete=one-time-code></label>
<button id=verify>Verify and open Archive</button></section>
<p><a href=/heimdall>Return to Heimdall</a></p></main>
<script>
const el=id=>document.getElementById(id), msg=el('msg'),add=el('add'),verify=el('verify'),otp=el('otp'),factor=el('factor');
const binding={accountId:"${owner}",sessionId:"${sid}"};
function clear(){el('secret').textContent='';otp.value='';add.hidden=el('check').hidden=true}
addEventListener('pagehide',clear);
addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
async function api(action,body){
 const res=await fetch('/api/auth/mfa/'+action,{cache:'no-store',redirect:'error',mode:'same-origin',
 ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,...binding})}:{})});
 if(!res.ok)throw Error();
 const data=await res.json();
 if(data.ok!==true)throw Error();
 return data;
}
function stop(){clear();msg.textContent='Verification stopped. Sign in again through Heimdall and retry.'}
function show(items){
 factor.replaceChildren(...items.map(f=>new Option(f.label||'Authenticator',f.id)));
 el('choice').hidden=items.length===1;
 el('check').hidden=false;otp.focus();
}
async function status(){
 const s=await api('status');
 if(s.accountId!==binding.accountId||s.sessionId!==binding.sessionId)return stop();
 if(s.aal2&&s.protected)return location.replace('/saikujo/archive');
 if(s.factors.length){msg.textContent='Enter the current code from your authenticator.';show(s.factors)}
 else if(s.canEnroll&&s.enrollment_allowed&&!s.protected){msg.textContent='Add a time-based authenticator to this staging account. Keep your setup key and codes private.';add.hidden=false}
 else stop();
}
add.onclick=async()=>{
 add.hidden=true;
 try{
 const f=await api('enroll',{});
 if(!f.id||!f.secret)throw Error();
 msg.textContent='Enter this setup key manually in your authenticator app. Choose time-based codes. This page clears the key after two minutes.';
 el('secret').textContent=f.secret;show([f]);setTimeout(stop,120000);
 }catch{stop()}
};
verify.onclick=async()=>{
 if(!/^[0-9]{6}$/.test(otp.value)){msg.textContent='Enter all six digits.';return}
 verify.disabled=true;
 try{await api('verify',{factorId:factor.value,code:otp.value});clear();location.replace('/saikujo/archive')}
 catch{otp.value='';verify.disabled=false;msg.textContent='Verification failed. Check the code or sign in again.'}
};
status().catch(stop);
</script></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"frame-ancestors 'none'"}});
}
