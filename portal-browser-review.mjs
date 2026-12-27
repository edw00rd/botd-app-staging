// Copyright 2026 FENRIR LLC. Offline staging navigation and signed-out checks.
// Chrome sees native page loads, CSP and redirects. Every request
// is intercepted. No network fallback, external auth, or account writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { chromium } from "playwright-core";

const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8")).vars;
assert.equal(config.ENVIRONMENT, "staging");
const origin = config.APP_URL;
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
const browser = await chromium.launch({executablePath: process.env.CHROME_BIN,headless:true});
try {
  for (const width of [390,1280]) {
    for (const enabled of [false,true]) {
      const env = {...config, ASSETS, SUPABASE_PUBLISHABLE_KEY:"sb_publishable_fixture_only_not_real",
        FENRIR_SHARED_AUTH_REVIEW:enabled?"1":"0", FENRIR_BIFROST_FRONT_DOOR_REVIEW:enabled?"1":"0"};
      const context = await browser.newContext({viewport:{width,height:844},serviceWorkers:"block"});
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on("pageerror",e=>errors.push(e.name));
      const calls = [];
      await context.route("**/*",async route=>{
        const request = route.request();
        const url = new URL(request.url());
        if(url.origin!==origin || request.method()!=="GET"){
          errors.push("unexpected origin or method");
          return route.abort();
        }
        if(url.pathname.startsWith("/api/")) calls.push(url.pathname);
        const response = await worker.fetch(new Request(url, {headers:request.headers()}),env,{});
        const headers = Object.fromEntries(response.headers);
        delete headers["set-cookie"];
        if(headers.location) headers.location = new URL(headers.location,origin).href;
        const bytes = Buffer.from(await response.arrayBuffer());
        await route.fulfill({status:response.status,headers,body:bytes});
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
} finally { await browser.close(); }
