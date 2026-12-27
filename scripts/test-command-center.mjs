// Copyright © 2026 FENRIR LLC. All rights reserved.
// Synthetic review: exercise the actual Worker router and UI status adapter.
// Never contacts Cloudflare, Supabase, Stripe, or a real family account.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { test } from "node:test";
import { sessionMessage, frontDoorPresentation, attachSessionCheck } from "../public/command-center.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workerFile = path.join(root, "src", ".command-center-test-" + process.pid + ".mjs");
await fs.writeFile(workerFile, (await fs.readFile(path.join(root, "src/worker.js"), "utf8"))
  .replace(/^import APP_HTML from .*?;\s*/, 'const APP_HTML = "<body>synthetic</body>";\n'));
const { default: worker } = await import(pathToFileURL(workerFile).href);
await fs.unlink(workerFile);

function fixture(environment = "staging") {
  const live = environment === "production";
  const assetCalls = [];
  const env = {
    ENVIRONMENT: environment,
    APP_URL: live ? "https://app.botdhockey.com" : "https://staging.botdhockey.com",
    SUPABASE_URL: live ? "https://stcobnlzdbkoakgvfaez.supabase.co" : "https://dolbsnodupgppvwnnlgd.supabase.co",
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        assetCalls.push({ pathname, method: request.method });
        const data = await fs.readFile(path.join(root, "public", pathname.slice(1)), "utf8");
        const headers = { "Content-Type": pathname.endsWith(".html") ? "text/html" : pathname.endsWith(".css") ? "text/css" : "text/javascript" };
        return new Response(request.method === "HEAD" ? null : data, { headers });
      }
    }
  };
  return { env, assetCalls };
}

function route(env, pathname, method = "GET") {
  return worker.fetch(new Request(env.APP_URL + pathname, { method }), env, {});
}

test("staging portal and direct assets route to reviewed static files, no-store", async () => {
  const { env, assetCalls } = fixture();
  for (const [url, asset] of [
    ["/command-center", "/command-center.html"],
    ["/command-center/", "/command-center.html"],
    ["/command-center.html", "/command-center.html"],
    ["/command-center.js?v=bifrost-cc-review.1", "/command-center.js"],
    ["/command-center.css", "/command-center.css"],
  ]) {
    const response = await route(env, url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get("Cache-Control"), /no-store/);
    assert.equal(assetCalls.at(-1).pathname, asset);
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  }
  const head = await route(env, "/command-center", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal(assetCalls.at(-1).method, "HEAD");
});

test("all portal assets are unavailable to the production Worker, including encoded names", async () => {
  const { env, assetCalls } = fixture("production");
  for (const routePath of ["/command-center", "/command-center/", "/command-center.html", "/command-center.js", "/command-center.css", "/command%2Dcenter.html"]) {
    const response = await route(env, routePath);
    assert.equal(response.status, 404, routePath);
  }
  assert.deepEqual(assetCalls, []);
});

test("mutation attempts denied and existing root still serves the application shell", async () => {
  const { env, assetCalls } = fixture();
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    assert.equal((await route(env, "/command-center", method)).status, 405, method);
  }
  assert.deepEqual(assetCalls, []);
  assert.equal((await route(env, "/")).status, 200);
  assert.equal(assetCalls.at(-1).pathname, "/index.html");
});

test("existing environment isolation rejects crossed project configuration", async () => {
  const { env, assetCalls } = fixture();
  env.SUPABASE_URL = "https://stcobnlzdbkoakgvfaez.supabase.co";
  assert.equal((await route(env, "/command-center")).status, 503);
  assert.deepEqual(assetCalls, []);
});

test("status adapter distinguishes signed out, existing session, MFA pending and recovery", () => {
  const user = { id: "synthetic-id", email: "private@example.invalid", roles: ["admin"], refresh_token: "synthetic-secret" };
  const result = sessionMessage({ ok: true, authenticated: true, mfaEnabled: true, user });
  assert.match(result, /sign-in recognized/);
  for (const hidden of [user.id, user.email, user.refresh_token, "admin"]) assert.ok(!result.includes(hidden));
  assert.match(sessionMessage({ ok: true, authenticated: false }), /No active sign-in/);
  assert.match(sessionMessage({ ok: true, authenticated: true, user, mfaEnabled: false }), /assurance is not active/);
  assert.match(sessionMessage({ ok: true, authenticated: true, mfaPending: true, user }), /Additional verification/);
  assert.match(sessionMessage({ ok: true, authenticated: true, recovery: true, user }), /recovery session/);
  for (const malformed of [null, {}, { ok: false }, { ok: true, authenticated: true }, { ok: true, authenticated: "true", user }]) {
    assert.match(sessionMessage(malformed), /unavailable/i);
  }
});

/** Minimal event harness; nothing touches browser storage or network. */
function ui(fetchSession) {
  const events = {}, elements = {};
  const ids = ["check-session","session-status","session-label","front-door-form",
    "front-door-email","front-door-password","front-door-submit","front-door-error","front-door-continue"];
  for (const id of ids) elements[id] = { value:"", dataset:{}, addEventListener(name, callback) { events[id+":"+name] = callback; } };
  const document = { getElementById:id=>elements[id], addEventListener(name,callback) { events[name]=callback; } };
  const window = { addEventListener(name,callback) { events[name]=callback; } };
  attachSessionCheck(document,fetchSession,window);
  return { elements, events, check:()=>events["check-session:click"](),
    submit:()=>events["front-door-form:submit"]({preventDefault(){}}) };
}

test("no automatic polling; disabled flag uses legacy checker and never exposes a credential form", async () => {
  const calls=[];
  const a=ui(async (url,options)=>{
    calls.push({url,options});
    return Response.json(url.endsWith("front-door")?{ok:true,state:"disabled"}:
      {ok:true,authenticated:true,user:{id:"fixture",email:"private@example.invalid"}});
  });
  assert.equal(calls.length,0);
  await a.check();
  assert.deepEqual(calls.map(c=>c.url),["/api/bifrost/front-door","/api/auth/session"]);
  assert.ok(calls.every(c=>c.options.method==="GET"&&c.options.credentials==="same-origin"&&c.options.redirect==="error"&&c.options.cache==="no-store"));
  assert.equal(a.elements["front-door-form"].hidden,true);
  assert.equal(a.elements["front-door-password"].disabled,true);
  await a.submit();
  assert.equal(calls.length,2);
});

test("enabled signed-out status is the only state that enables login", async () => {
  for (const state of ["verified","recovery","mfa-pending","denied","session-unavailable","signed-out","unknown",["signed-out"],"__proto__"]) {
    const a=ui(async ()=>Response.json({ok:true,state}));
    await a.check();
    assert.equal(a.elements["front-door-form"].hidden,state!=="signed-out");
    assert.equal(a.elements["front-door-submit"].disabled,state!=="signed-out");
  }
  assert.equal(frontDoorPresentation({ok:false,state:"signed-out"}).state,"unavailable");
});

test("real login POST contract, clears password, and observes GET instead of trusting POST success", async () => {
  const calls=[];
  const a=ui(async (url,options)=>{
    calls.push({url,options});
    if(calls.length===1)return Response.json({ok:true,state:"signed-out"});
    if(calls.length===2)return Response.json({ok:true,mfaPending:false});
    return Response.json({ok:true,state:"mfa-pending",private:"fixture-secret"});
  });
  await a.check();
  a.elements["front-door-email"].value="fixture@example.invalid";
  a.elements["front-door-password"].value="fictional-password";
  const pending=a.submit();
  assert.equal(a.elements["front-door-password"].value,"");
  await a.submit();
  await pending;
  assert.deepEqual(calls.map(c=>c.options.method),["GET","POST","GET"]);
  assert.ok(calls.every(c=>c.url==="/api/bifrost/front-door"));
  assert.deepEqual(JSON.parse(calls[1].options.body),{email:"fixture@example.invalid",password:"fictional-password"});
  assert.equal(a.elements["session-label"].dataset.state,"mfa-pending");
  assert.equal(a.elements["front-door-continue"].href,"/");
  assert.ok(!a.elements["session-status"].textContent.includes("fixture-secret"));
});

test("lost POST response does not retry and requires explicit recheck", async ()=>{
  let calls=0;
  const a=ui(async ()=>{ if(++calls===1)return Response.json({ok:true,state:"signed-out"});throw Error("network"); });
  await a.check(); await a.submit(); await a.submit();
  assert.equal(calls,2);
  assert.equal(a.elements["front-door-form"].hidden,true);
  assert.match(a.elements["front-door-error"].textContent,/uncertain/);
});

test("a stale response after pagehide is discarded and sensitive fields are cleared", async ()=>{
  let finish;
  const a=ui(()=>new Promise(resolve=>{finish=resolve;}));
  const pending=a.check();
  assert.equal(a.elements["check-session"].disabled,true);
  a.elements["front-door-password"].value="fixture-secret";
  a.events.pagehide();
  assert.equal(a.elements["front-door-password"].value,"");
  finish(Response.json({ok:true,state:"signed-out"}));
  await pending;
  assert.equal(a.elements["check-session"].disabled,false);
  assert.equal(a.elements["front-door-form"].hidden,true);
  assert.match(a.elements["session-status"].textContent,/Not checked/);
});

test("pending login remains serialized while hidden, with no stale status or second request", async ()=>{
  let finish, calls=0;
  const a=ui(()=>++calls===1?Response.json({ok:true,state:"signed-out"}):new Promise(resolve=>{finish=resolve;}));
  await a.check();const submitting=a.submit();a.events.pagehide();await a.check();await a.submit();
  assert.equal(calls,2);
  finish(Response.json({ok:true}));await submitting;
  assert.equal(calls,2);
  assert.equal(a.elements["front-door-form"].hidden,true);
  assert.equal(a.elements["check-session"].disabled,false);
});

test("actual Worker MFA pending shape is not misreported as a logged-out account", ()=>{
  assert.match(sessionMessage({ok:true,authenticated:false,mfaPending:true,mfaEnabled:true}),/Additional verification/);
});

test("static portal has fixed links, no credential fields and explicit connection limitations", async () => {
  const html=await fs.readFile(path.join(root,"public/command-center.html"),"utf8");
  assert.match(html,/https:\/\/academy\.botdhockey\.com\//);
  assert.match(html,/class="app-card playbook" href="\/"/);
  assert.match(html,/does not yet unify/);
  assert.match(html,/Not connected/);
  assert.doesNotMatch(html, /<form\b|type="password"|<input\b/i);
  assert.doesNotMatch(html, /href="\/heimdall"/);
});

test("only Heimdall owns credential inputs and both switches control the portal link", async () => {
  const { env } = fixture();
  for (const shared of ["0", "1"]) {
    for (const gate of ["0", "1"]) {
      env.FENRIR_SHARED_AUTH_REVIEW = shared;
      env.FENRIR_BIFROST_FRONT_DOOR_REVIEW = gate;
      const enabled = shared === "1" && gate === "1";
      for (const path of ["/command-center", "/command-center.html", "/command-center/"]) {
        const response = await route(env, path);
        assert.equal(response.status, 200);
        assert.match(response.headers.get("Cache-Control"), /no-store/);
        const html = await response.text();
        assert.doesNotMatch(html, /<form\b|<input\b/i);
        assert.equal(html.includes('href="/heimdall"'), enabled);
      }
      const page = await route(env, "/heimdall");
      assert.equal(page.status, enabled ? 200 : 404);
      if (!enabled) continue;
      const html = await page.text();
      assert.match(html, /<form[^>]+method="post"[^>]+action="\/api\/bifrost\/front-door"[^>]+hidden/);
      const inputs = html.match(/<input\b[^>]+>/g);
      assert.equal(inputs.length, 2);
      for (const input of inputs) {
        assert.match(input, /disabled/);
        assert.doesNotMatch(input, /\sname=/);
      }
    }
  }
});

test("legacy portal suppresses duplicate checks and ignores a stale result after restore", async () => {
  const events = {}, calls = [], pending = [];
  const button = { addEventListener(name, fn) { events[name] = fn; } };
  const status = {};
  const doc = { getElementById(id) {
    return id === "check-session" ? button : id === "session-status" ? status : null;
  }};
  attachSessionCheck(doc, (url, options) => {
    calls.push({url, options});
    return new Promise(resolve => pending.push(resolve));
  }, { addEventListener(name, fn) { events[name] = fn; } });
  assert.equal(calls.length, 0);
  const first = events.click();
  await events.click();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {url: "/api/auth/session", options: {
    method: "GET", credentials: "same-origin", cache: "no-store",
    redirect: "error", headers: {Accept: "application/json"}
  }});
  events.pagehide();
  events.pageshow({persisted:true});
  const second = events.click();
  pending[0](Response.json({ok:true, authenticated:true, user:{id:"old"}}));
  await first;
  assert.equal(button.disabled, true);
  assert.match(status.textContent, /Checking/);
  pending[1](Response.json({ok:true, authenticated:false}));
  await second;
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /No active sign-in/);
});

test("rendered portal uses a manual session check with either gate setting", async () => {
  const { env } = fixture();
  env.FENRIR_SHARED_AUTH_REVIEW = "1";
  for (const flag of ["0", "1"]) {
    env.FENRIR_BIFROST_FRONT_DOOR_REVIEW = flag;
    const html = await (await route(env, "/command-center")).text();
    const events = {}, calls = [];
    const elements = new Map();
    for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
      elements.set(id, { dataset: {}, addEventListener(name, fn) { events[id + ":" + name] = fn; } });
    }
    const doc = { getElementById: id => elements.get(id),
      addEventListener(name, fn) { events[name] = fn; } };
    const win = { addEventListener(name, fn) { events[name] = fn; } };
    attachSessionCheck(doc, async (url, options) => {
      calls.push([url, options.method]);
      return Response.json({ok:true, authenticated:true, user:{id:"private-id"}, mfaEnabled:true});
    }, win);
    assert.deepEqual(calls, []);
    await events["check-session:click"]();
    assert.deepEqual(calls, [["/api/auth/session", "GET"]]);
    assert.equal(elements.get("session-label").dataset.state, "recognized");
    assert.equal(elements.get("session-label").hidden, false);
    assert.doesNotMatch(elements.get("session-status").textContent, /private-id/);
    doc.visibilityState = "hidden";
    events.visibilitychange();
    assert.equal(elements.get("session-label").dataset.state, "unchecked");
    assert.equal(calls.length, 1);
  }
});
