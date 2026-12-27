// Copyright 2026 FENRIR LLC. Offline staging navigation and signed-out checks.
// Chrome sees native page loads, CSP and redirects. Only loopback
// is permitted. No network fallback, external auth, or account writes.
import {createServer} from "node:http";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { chromium } from "playwright-core";

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8")).vars;
assert.equal(config.ENVIRONMENT, "staging");
const app = config.APP_URL;
const types = new Map([["html","text/html"],["js","text/javascript"],["css","text/css"],["webp","image/webp"]]);
const ASSETS = {
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (!/^\/[a-z0-9-]+\.(html|js|css|webp)$/.test(path)) return new Response(null, {status:404});
    return new Response(readFileSync("public" + path), {
      headers: {"Content-Type": types.get(path.split(".").pop())}
    });
  }
};

// Load Wrangler's text module as a string in Node with the original Worker intact.
registerHooks({load(url, context, next) {
  if (!url.endsWith(".html.txt")) return next(url,context);
  return {format:"module",shortCircuit:true,source:"export default "+JSON.stringify(readFileSync(new URL(url),"utf8"))};
}});
const {default:worker} = await import("./src/worker.js");
const errors = [];
globalThis.fetch = async () => {
  errors.push("provider request");
  throw Error("No remote requests in browser checks");
};
// Native loopback keeps the second request of a redirect inside the fixture.
const browser = await chromium.launch({executablePath: process.env.CHROME_BIN,headless:true,
  args:["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]});
let active, origin;
const server = createServer(async (req,res)=>{
  try {
    assert.equal(req.headers.host,new URL(origin).host);
    const url = new URL(req.url,origin);
    assert.equal(url.origin,origin);
    assert.equal(req.method,"GET");
    if(url.pathname.startsWith("/api/")) active.calls.push(url.pathname);
    const response = await worker.fetch(new Request(app+url.pathname+url.search),active.env,{});
    const headers=Object.fromEntries(response.headers);
    delete headers["set-cookie"];
    if(headers.location) {
      const destination=new URL(headers.location,app);
      assert.equal(destination.origin,app);
      headers.location=destination.pathname+destination.search;
      active.redirects.push([response.status,headers.location]);
    }
    res.writeHead(response.status,headers).end(Buffer.from(await response.arrayBuffer()));
  } catch(e) {
    errors.push(e.name);
    res.writeHead(500).end();
  }
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
origin="http://127.0.0.1:"+server.address().port;
try {
  for (const width of [390,1280]) {
    for (const enabled of [false,true]) {
      const env = {...config, ASSETS, SUPABASE_PUBLISHABLE_KEY:"sb_publishable_fixture_only_not_real",
        FENRIR_SHARED_AUTH_REVIEW:enabled?"1":"0", FENRIR_BIFROST_FRONT_DOOR_REVIEW:enabled?"1":"0"};
      const context = await browser.newContext({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390,serviceWorkers:"block"});
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on("pageerror",e=>errors.push(e.name));
      const calls = [];
      active = {env,calls,redirects:[]};
      await context.route("**/*", route => {
        if(new URL(route.request().url()).origin === origin) return route.continue();
        errors.push("external request");
        return route.abort();
      });
      const portal = await page.goto(origin+"/command-center");
      assert.equal(portal.status(),200);
      assert.match(portal.headers()["cache-control"],/no-store/);
      assert.equal(await page.locator("form,input").count(),0);
      assert.equal(await page.locator('a[href="/heimdall"]').count(),Number(enabled));
      assert.deepEqual(calls,[]);
      await page.locator("#check-session").click();
      await page.locator('#session-label[data-state="signed-out"]').waitFor();
      assert.deepEqual(calls,["/api/auth/session"]);
      assert.equal(await page.locator(".app-card.playbook").getAttribute("href"),"/");
      assert.equal(await page.locator(".app-card.academy").count(),1);
      if(enabled) {
        await page.locator('a[href="/heimdall"]').click();
        await page.locator("#front-door-password:enabled").waitFor();
        assert.equal(page.url(),origin+"/heimdall");
        await page.locator('a[href="/heimdall/register"]').click();
        await page.locator("#gate-register").waitFor();
        await page.goto(origin+"/saikujo");
        assert.deepEqual(active.redirects,[[303,"/heimdall"]]);
        await page.locator("#front-door-password:enabled").waitFor();
        assert.equal(page.url(),origin+"/heimdall");
      } else {
        // A top-level empty 404 can become Chrome's internal error page.
        // Check the raw response status and body from the portal instead.
        for(const path of ["/heimdall","/saikujo"]) {
          const result = await page.evaluate(async path=>{
            const response = await fetch(path,{redirect:"error",cache:"no-store"});
            return [response.status,await response.text()];
          },path);
          assert.deepEqual(result,[404,""]);
        }
      }
      await page.goto(origin+"/");
      await page.locator("#signinForm").waitFor({state:"attached"});
      assert.equal(await page.locator("#workshop-entry").count(),Number(enabled));
      if(enabled) {
        await page.locator('#workshop-entry a[href="/heimdall"]').click();
        await page.locator("#front-door-password:enabled").waitFor();
      }
      await page.goto(origin+"/?from=heimdall");
      assert.equal(await page.locator("#workshop-entry").count(),0);
      assert.equal(await page.locator("#mfaDialog").count(),1);
      assert.deepEqual(errors,[]);
      console.log("PASS Chrome",width,enabled?"enabled":"disabled");
      await context.close();
    }
  }
} finally { server.close(); await browser.close(); }
