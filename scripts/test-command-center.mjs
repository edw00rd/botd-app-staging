// Copyright © 2026 FENRIR LLC. All rights reserved.
// Synthetic review: exercise the actual Worker router and UI status adapter.
// Never contacts Cloudflare, Supabase, Stripe, or a real family account.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { test } from "node:test";
import { sessionMessage, sessionPresentation, attachSessionCheck } from "../public/command-center.js";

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

test("session check has fixed same-origin GET, no polling, and no write to storage; stale response discarded", async () => {
  const events = {};
  const button = { disabled: false, addEventListener(name, callback) { events[name] = callback; } };
  const status = { textContent: "" };
  const document = { getElementById(id) { return id === "check-session" ? button : id === "session-status" ? status : null; } };
  const window = { addEventListener(name, callback) { events[name] = callback; } };
  let finish;
  const calls = [];
  attachSessionCheck(document, (url, options) => {
    calls.push({ url, options });
    return new Promise(resolve => { finish = resolve; });
  }, window);
  assert.deepEqual(calls, []);
  const pending = events.click();
  assert.equal(button.disabled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/auth/session");
  assert.deepEqual(calls[0].options, {
    method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", headers: { Accept: "application/json" }
  });
  await events.click();
  assert.equal(calls.length, 1);
  events.pagehide();
  finish(Response.json({ ok: true, authenticated: true, user: { id: "synthetic" } }));
  await pending;
  assert.equal(button.disabled, false);
  assert.match(status.textContent, /Not checked/);
});

test("static portal has fixed app links, no credential form, and explicit connection limitations", async () => {
  const html = await fs.readFile(path.join(root, "public/command-center.html"), "utf8");
  assert.match(html, /https:\/\/academy\.botdhockey\.com\//);
  assert.match(html, /class="app-card playbook" href="\/"/);
  assert.match(html, /does not yet unify/);
  assert.match(html, /Not connected/);
  assert.doesNotMatch(html, /<form\b|type="password"|<input\b/i);
});

test("actual existing Worker session shapes establish Playbook observation only", () => {
  const privateUser = { id: "mock-id", email: "private@example.invalid", role: "admin" };
  assert.equal(sessionPresentation({ ok: true, authenticated: false }).state, "signed-out");
  const recognized = sessionPresentation({ ok: true, authenticated: true, user: privateUser, recovery: false });
  assert.equal(recognized.state, "recognized");
  assert.match(recognized.label, /Playbook/);
  assert.doesNotMatch(JSON.stringify(recognized), /mock-id|private@example|admin/);
  assert.equal(sessionPresentation({ ok: true, authenticated: true, user: privateUser, recovery: true }).state, "recovery");
  assert.equal(sessionPresentation({ ok: true, authenticated: true, user: privateUser, mfaPending: true }).state, "mfa-pending");
  for (const bad of [
    { ok: true, authenticated: false, recovery: true },
    { ok: true, authenticated: false, mfaPending: true },
    { ok: true, authenticated: true, user: privateUser, recovery: "false" },
    { ok: true, authenticated: true, user: privateUser, mfaEnabled: 1 },
    { ok: true, authenticated: true, user: { id: " " } },
    { ok: true, authenticated: true, recovery: true }
  ]) assert.equal(sessionPresentation(bad).state, "unavailable");
});

test("background navigation clears status and old response cannot overwrite a newer check", async () => {
  const events = {}, requests = [];
  const button = { disabled: false, addEventListener(name, cb) { events[name] = cb; } };
  const label = { textContent: "", dataset: {} }, status = { textContent: "" };
  const document = {
    visibilityState: "visible",
    getElementById(id) { return { "check-session": button, "session-label": label, "session-status": status }[id]; },
    addEventListener(name, cb) { events[name] = cb; }
  };
  const window = { addEventListener(name, cb) { events[name] = cb; } };
  attachSessionCheck(document, () => new Promise(resolve => requests.push(resolve)), window);
  const old = events.click();
  assert.equal(label.dataset.state, "checking");
  document.visibilityState = "hidden";
  events.visibilitychange();
  assert.equal(label.dataset.state, "unchecked");
  document.visibilityState = "visible";
  const current = events.click();
  requests[1](Response.json({ ok: true, authenticated: false }));
  await current;
  requests[0](Response.json({ ok: true, authenticated: true, user: { id: "old" } }));
  await old;
  assert.equal(label.dataset.state, "signed-out");
  assert.equal(button.disabled, false);
});

test("portal keeps Academy independent and identity connection pending", async () => {
  const html = await fs.readFile(path.join(root, "public/command-center.html"), "utf8");
  assert.match(html, /Sign-in managed by Academy/);
  assert.match(html, /Uses the sign-in on this site/);
  assert.match(html, /Connection pending/);
  assert.match(html, /bifrost-cc-review\.2/);
});

test("failed session check leaves only a fixed status and retry available", async () => {
  let click;
  const button = { disabled: false, addEventListener(name, cb) { click = cb; } };
  const label = { textContent: "", dataset: {} }, status = { textContent: "" };
  const document = {
    getElementById(id) { return { "check-session": button, "session-label": label, "session-status": status }[id]; }
  };
  let fail = true;
  attachSessionCheck(document, async () => {
    if (fail) throw new Error("sensitive mock diagnostic");
    return Response.json({ ok: true, authenticated: true, user: { id: "mock" } });
  }, { addEventListener() {} });
  await click();
  assert.equal(label.dataset.state, "unavailable");
  assert.doesNotMatch(status.textContent, /sensitive mock diagnostic/);
  assert.equal(button.disabled, false);
  fail = false;
  await click();
  assert.equal(label.dataset.state, "recognized");
});
