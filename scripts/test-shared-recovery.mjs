// Copyright © 2026 FENRIR LLC. All rights reserved.
// No network, credentials, or real provider operations.
import assert from "node:assert/strict";
import { createRecoveryAdapter } from "../src/identity-recovery.js";
const user="11111111-1111-4111-8111-111111111111";
const sid="11111111-1111-4111-8111-111111111112";
const factor="11111111-1111-4111-8111-111111111113";
const other="11111111-1111-4111-8111-111111111114";
const binding={accountId:user,sessionId:sid};
function fixture(options={}) {
    const calls=[]; let claimed=false,registered=false;
    const adapter=createRecoveryAdapter({
        sessionId:token=>token==="wrong-session"?other:sid,
        register:async(u,s)=>{calls.push("register");assert.equal(u,user);assert.equal(s,sid);registered=options.register!==false;return registered;},
        rpc:async(token,name)=>{
            calls.push(name);
            if(name==="academy_recovery_available")return options.enabled!==false;
            if(name==="academy_recovery_status"){
                if(!registered||claimed)throw Error("No live transaction");
                return {required:options.required!==false,satisfied:options.required===false||token==="upgraded"||token==="wrong-session",factors:options.noFactors?[]:[{id:factor}]};
            }
            if(name==="fenrir_begin_recovery_reset"){if(claimed)return false;claimed=true;return options.claim!==false;}
            throw Error("Unexpected RPC");
        },
        auth:async(token,path,opts)=>{
            calls.push(path);
            if(path==="/recover")return {};
            if(path==="/verify"){assert.equal(opts.body.type,"recovery");return {access_token:"primary",user:{id:user},refresh_token:"never-return"};}
            if(path==="/user"&&opts.method==="GET")return {id:options.wrongUser?other:user};
            if(path.endsWith("/challenge"))return {id:other};
            if(path.endsWith("/verify"))return {access_token:options.changedSession?"wrong-session":"upgraded"};
            if(path==="/user"&&opts.method==="PUT"){if(options.failUpdate)throw Error("Update uncertain");return {id:user};}
            if(path==="/logout?scope=global"){if(options.failLogout)throw Error("Logout uncertain");return {};}
            throw Error("Unexpected Auth call");
        }
    });
    return {adapter,calls};
}
let count=0;
async function test(name,fn){await fn();count++;console.log("PASS "+name);}
await test("disabled recovery cannot send email",async()=>{const {adapter,calls}=fixture({enabled:false});await assert.rejects(adapter.requestCode("fixture@example.invalid"));assert.ok(!calls.includes("/recover"));});
await test("recovery request uses availability gate",async()=>{const {adapter,calls}=fixture();await adapter.requestCode("fixture@example.invalid");assert.deepEqual(calls,["academy_recovery_available","/recover"]);});
await test("six digits are not email recovery",async()=>{const {adapter,calls}=fixture();await assert.rejects(adapter.verifyEmail("fixture@example.invalid","123456"));assert.equal(calls.length,0);});
await test("unbound provider session rejected",async()=>{const {adapter}=fixture();await assert.rejects(adapter.context("primary"));});
await test("provider identity mismatch rejected before registration",async()=>{const {adapter,calls}=fixture({wrongUser:true});await assert.rejects(adapter.verifyEmail("fixture@example.invalid","12345678"));assert.ok(!calls.includes("register"));});
await test("failed registration denies recovery",async()=>{const {adapter}=fixture({register:false});await assert.rejects(adapter.verifyEmail("fixture@example.invalid","12345678"));});
await test("email verification binds recovery and omits refresh token",async()=>{const {adapter}=fixture();const result=await adapter.verifyEmail("fixture@example.invalid","12345678");assert.equal(result.status.satisfied,false);assert.deepEqual(Object.keys(result).sort(),["status","token"]);});
await test("protected account cannot reset using email alone",async()=>{const {adapter,calls}=fixture();await adapter.verifyEmail("fixture@example.invalid","12345678");await assert.rejects(adapter.reset("primary",binding,"fixture long password"));assert.ok(!calls.includes("fenrir_begin_recovery_reset"));});
await test("foreign authenticator rejected",async()=>{const {adapter,calls}=fixture();await adapter.verifyEmail("fixture@example.invalid","12345678");await assert.rejects(adapter.verifyFactor("primary",binding,other,"123456"));assert.ok(!calls.some(x=>x.endsWith("/challenge")));});
await test("wrong tab binding rejected",async()=>{const {adapter}=fixture();await adapter.verifyEmail("fixture@example.invalid","12345678");await assert.rejects(adapter.verifyFactor("primary",{...binding,sessionId:other},factor,"123456"));});
await test("factor result changing session rejected",async()=>{const {adapter}=fixture({changedSession:true});await adapter.verifyEmail("fixture@example.invalid","12345678");await assert.rejects(adapter.verifyFactor("primary",binding,factor,"123456"));});
await test("existing factor verifies recovery",async()=>{const {adapter}=fixture();await adapter.verifyEmail("fixture@example.invalid","12345678");assert.equal((await adapter.verifyFactor("primary",binding,factor,"123456")).status.satisfied,true);});
await test("weak and oversized password rejected",async()=>{const {adapter,calls}=fixture({required:false});await adapter.verifyEmail("fixture@example.invalid","12345678");await assert.rejects(adapter.reset("primary",binding,"short"));await assert.rejects(adapter.reset("primary",binding,"😀".repeat(20)));assert.ok(!calls.includes("fenrir_begin_recovery_reset"));});
await test("retirement before update; replay rejected",async()=>{const {adapter,calls}=fixture({required:false});await adapter.verifyEmail("fixture@example.invalid","12345678");const result=await adapter.reset("primary",binding,"fixture long password");assert.deepEqual(result,{passwordChanged:true,priorSessionsRetired:true,globalSignout:true});assert.ok(calls.indexOf("fenrir_begin_recovery_reset")<calls.lastIndexOf("/user"));await assert.rejects(adapter.reset("primary",binding,"fixture long password"));});
await test("failed retirement prevents update",async()=>{const {adapter,calls}=fixture({required:false,claim:false});await adapter.verifyEmail("fixture@example.invalid","12345678");await assert.rejects(adapter.reset("primary",binding,"fixture long password"));assert.ok(!calls.includes("/logout?scope=global"));});
await test("uncertain update is not reported as successful",async()=>{const {adapter}=fixture({required:false,failUpdate:true});await adapter.verifyEmail("fixture@example.invalid","12345678");assert.equal((await adapter.reset("primary",binding,"fixture long password")).passwordChanged,false);});
await test("global logout failure is explicit",async()=>{const {adapter}=fixture({required:false,failLogout:true});await adapter.verifyEmail("fixture@example.invalid","12345678");assert.deepEqual(await adapter.reset("primary",binding,"fixture long password"),{passwordChanged:true,priorSessionsRetired:true,globalSignout:false});});
console.log(count+" shared recovery adapter checks passed.");
