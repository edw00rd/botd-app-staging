// Copyright © 2026 FENRIR LLC. All rights reserved.
// Offline tests of test-harness safety primitives; never claim signed coverage.
import assert from "node:assert/strict";
import {test} from "node:test";
import {mapWorkerRequest,parseLocalStatus,totp} from "./test-bifrost-front-door-signed.mjs";
const base="https://dolbsnodupgppvwnnlgd.supabase.co";
const key="sb_publishable_"+"p".repeat(40);
const anon="synthetic-anon";
const local="http://127.0.0.1:54321";
const init={method:"POST",headers:{apikey:key,Authorization:"Bearer synthetic-signed-token"},
  body:'{"fixture":true}'};
test("recognized RPC maps only to loopback and preserves caller",()=>{
  const [url,opts]=mapWorkerRequest(base+"/rest/v1/rpc/fenrir_playbook_assurance",init,anon);
  assert.equal(url,local+"/rest/v1/rpc/fenrir_playbook_assurance");
  assert.equal(opts.headers.get("Authorization"),"Bearer synthetic-signed-token");
  assert.equal(opts.headers.get("apikey"),anon);
  assert.equal(opts.body,init.body);
  assert.equal(opts.redirect,"error");
});
test("password grant uses local anonymous bearer, not a backend credential",()=>{
  const [,opts]=mapWorkerRequest(base+"/auth/v1/token?grant_type=password",
    {method:"POST",headers:{apikey:key}},anon);
  assert.equal(opts.headers.get("Authorization"),"Bearer "+anon);
});
for (const target of [
  "https://stcobnlzdbkoakgvfaez.supabase.co/auth/v1/user",
  "https://api.stripe.com/v1/customers",
  base+"/auth/v1/admin/users",
  base+"/rest/v1/entitlements",
  base+"/rest/v1/rpc/yggdrasil_enroll_pilot",
  base+"/auth/v1/token?grant_type=password&extra=yes",
  base+"/auth/v1/token?grant_type=password#fragment",
]) test("transport rejects "+target.split("/").at(-1),()=>{
  assert.throws(()=>mapWorkerRequest(target,init,anon),/Unexpected Worker outbound/);
});
test("transport rejects unexpected key and method",()=>{
  assert.throws(()=>mapWorkerRequest(base+"/rest/v1/rpc/fenrir_playbook_assurance",
    {...init,headers:{apikey:"secret"}},anon));
  assert.throws(()=>mapWorkerRequest(base+"/rest/v1/rpc/fenrir_playbook_assurance",
    {...init,method:"DELETE"},anon));
});
test("only exact local status URL accepted",()=>{
  const status=url=>'API_URL="'+url+'"\nANON_KEY="fixture-a"\nSERVICE_ROLE_KEY="fixture-b"\n';
  assert.deepEqual(parseLocalStatus(status(local)),{anon:"fixture-a",service:"fixture-b"});
  for(const url of [base,"http://127.0.0.1:54322",local+"/path",local+"@example.invalid",
    "https://127.0.0.1:54321",local+"?secret=1"]) assert.throws(()=>parseLocalStatus(status(url)));
  assert.throws(()=>parseLocalStatus(status(local)+'API_URL="'+local+'"\n'));
  assert.throws(()=>parseLocalStatus('API_URL="'+local+'"\nANON_KEY="x"\nSERVICE_ROLE_KEY="x"'));
});
test("six-digit TOTP helper matches RFC 6238 SHA-1 vector suffix",()=>{
  assert.equal(totp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",59000),"287082");
});
