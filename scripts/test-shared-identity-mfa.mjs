// Copyright © 2026 FENRIR LLC. All rights reserved.
// Mock-only tests: no real provider, database, credentials or network.
import { createMfaAdapter, interpretAssurance, requireVerifiedAssurance } from "../src/identity-mfa.js";

const USER = "00000000-0000-4000-8000-000000000001";
const FACTOR = "00000000-0000-4000-8000-000000000002";
const NEW = "00000000-0000-4000-8000-000000000003";
const CHALLENGE = "00000000-0000-4000-8000-000000000004";
const OTHER = "00000000-0000-4000-8000-000000000005";
const base = { state: "verified", required: false, protected: false, aal2: false, fresh: true, enrollment_allowed: true };
const pending = { ...base, state: "mfa_pending", required: true, protected: true, enrollment_allowed: false };
const upgraded = { ...pending, state: "verified", aal2: true };
const session = { accessToken: "fixture-primary", user: { id: USER }, recovery: false };
const owned = { id: FACTOR, factor_type: "totp", status: "verified", friendly_name: "Fixture" };
const unverified = { id: NEW, factor_type: "totp", status: "unverified" };

function fixture(overrides = {}) {
    const calls = [];
    let sticky = false;
    const adapter = createMfaAdapter({
        makeLabel: () => "Fixture authenticator",
        rpc: async (token, name, body) => {
            calls.push({ kind: "rpc", token, name, body });
            if (name === "fenrir_begin_mfa_factor_add") return overrides.begin !== false;
            if (name === "fenrir_finish_mfa_factor_add") return overrides.finish !== false;
            if (name === "fenrir_confirm_playbook_mfa") {
                if (overrides.confirm === false) return false;
                sticky = true;
                return true;
            }
            if (name !== "fenrir_playbook_assurance") throw Error("Unexpected RPC");
            if (token === "fixture-upgraded") {
                return { ...(overrides.next || upgraded), ...(sticky ? { protected: true } : {}) };
            }
            return overrides.start || pending;
        },
        auth: async (token, path, options) => {
            calls.push({ kind: "auth", token, path, options });
            if (path === "/user") {
                return {
                    id: token === "fixture-upgraded" && overrides.wrongUser ? OTHER : USER,
                    factors: overrides.factors || [owned, unverified]
                };
            }
            if (path === "/factors") return overrides.enrollment || { id: NEW, totp: { secret: "FIXTUREONLY" } };
            if (path.endsWith("/challenge")) return overrides.challenge || { id: CHALLENGE };
            if (path.endsWith("/verify")) {
                if (overrides.rejectCode) throw Error("Fixture code rejected");
                return overrides.verification || { access_token: "fixture-upgraded", refresh_token: "fixture-refresh", expires_in: 3600 };
            }
            throw Error("Unexpected auth path");
        }
    });
    return { adapter, calls };
}

function ok(condition, message) {
    if (!condition) throw Error(message || "Assertion failed");
}
async function denied(fn, code) {
    let caught;
    try { await fn(); } catch (error) { caught = error; }
    ok(caught && (!code || caught.code === code), "Expected rejection: " + (code || "any"));
}

export async function runTests() {
    const tests = [];
    async function test(name, fn) {
        await fn();
        tests.push(name);
    }
    await test("ordinary non-MFA assurance accepted", () => ok(requireVerifiedAssurance(base).state === "verified"));
    await test("pending MFA denied application access", () => denied(() => requireVerifiedAssurance(pending), "mfa_required"));
    await test("denied state denied application access", () => denied(() => requireVerifiedAssurance({ state: "denied" }), "authentication_required"));
    await test("null policy fails closed", () => denied(() => interpretAssurance(null), "policy_unavailable"));
    await test("unknown state fails closed", () => denied(() => interpretAssurance({ ...base, state: "other" }), "policy_unavailable"));
    await test("contradictory verified AAL1 rejected", () => denied(() => interpretAssurance({ ...pending, state: "verified" }), "policy_unavailable"));
    await test("sticky cannot allow initial enrollment", () => denied(() => interpretAssurance({ ...pending, enrollment_allowed: true }), "policy_unavailable"));
    await test("expired fresh-enrollment contradiction rejected", () => denied(() => interpretAssurance({ ...base, fresh: false }), "policy_unavailable"));
    await test("pending status shows verified factors only", async () => {
        const { adapter } = fixture();
        const status = await adapter.status(session);
        ok(status.state === "mfa_pending" && !status.canEnroll && status.factors.length === 1 && status.factors[0].id === FACTOR);
        ok(!("access_token" in status) && !("secret" in status));
    });
    await test("recovery session blocked before calls", async () => {
        const { adapter, calls } = fixture();
        await denied(() => adapter.status({ ...session, recovery: true }), "authentication_required");
        ok(calls.length === 0);
    });
    await test("denied account does not fetch factors", async () => {
        const { adapter, calls } = fixture({ start: { state: "denied" } });
        await denied(() => adapter.status(session), "authentication_required");
        ok(calls.length === 1);
    });
    await test("protected AAL1 cannot enroll", async () => {
        const { adapter, calls } = fixture();
        await denied(() => adapter.enroll(session), "mfa_required");
        ok(!calls.some(call => call.path === "/factors"));
    });
    await test("fresh first enrollment uses provider", async () => {
        const { adapter } = fixture({ start: base, factors: [] });
        const result = await adapter.enroll(session);
        ok(result.id === NEW && result.secret === "FIXTUREONLY");
    });
    await test("fresh AAL2 can add backup", async () => {
        const { adapter, calls } = fixture({ start: upgraded });
        ok((await adapter.enroll(session)).id === NEW);
        ok(calls.some(call => call.name === "fenrir_begin_mfa_factor_add" && call.body.p_factor === NEW && call.token === session.accessToken));
    });
    await test("backup setup requires explicit approval", async () => {
        const { adapter } = fixture({ start: upgraded, begin: false });
        await denied(() => adapter.enroll(session), "mfa_required");
    });
    await test("backup verification consumes exact approval before assurance", async () => {
        const { adapter, calls } = fixture({ start: upgraded });
        ok((await adapter.verify(session, NEW, "012345")).access_token === "fixture-upgraded");
        const finish = calls.findIndex(call => call.name === "fenrir_finish_mfa_factor_add");
        const assurance = calls.findIndex(call => call.name === "fenrir_playbook_assurance" && call.token === "fixture-upgraded");
        ok(finish >= 0 && assurance > finish && calls[finish].body.p_factor === NEW);
    });
    await test("backup verification cannot succeed without approval completion", async () => {
        const { adapter } = fixture({ start: upgraded, finish: false });
        await denied(() => adapter.verify(session, NEW, "012345"), "mfa_required");
    });
    await test("old AAL2 cannot add backup", async () => {
        const { adapter } = fixture({ start: { ...upgraded, fresh: false } });
        await denied(() => adapter.enroll(session), "mfa_required");
    });
    await test("malformed enrollment result rejected", async () => {
        const { adapter } = fixture({ start: base, enrollment: { id: NEW } });
        await denied(() => adapter.enroll(session), "provider_unavailable");
    });
    await test("eight-digit email code not accepted as TOTP", async () => {
        const { adapter, calls } = fixture();
        await denied(() => adapter.verify(session, FACTOR, "12345678"), "invalid_mfa_code");
        ok(calls.length === 0);
    });
    await test("foreign factor rejected", async () => {
        const { adapter, calls } = fixture();
        await denied(() => adapter.verify(session, OTHER, "012345"), "mfa_required");
        ok(!calls.some(call => call.path?.endsWith("/challenge")));
    });
    await test("protected AAL1 cannot verify newly enrolled factor", async () => {
        const { adapter, calls } = fixture();
        await denied(() => adapter.verify(session, NEW, "012345"), "mfa_required");
        ok(!calls.some(call => call.path?.endsWith("/challenge")));
    });
    await test("invalid provider challenge rejected", async () => {
        const { adapter } = fixture({ challenge: { id: "invalid" } });
        await denied(() => adapter.verify(session, FACTOR, "012345"), "provider_unavailable");
    });
    await test("wrong code does not confirm protection", async () => {
        const { adapter, calls } = fixture({ rejectCode: true });
        await denied(() => adapter.verify(session, FACTOR, "012345"));
        ok(!calls.some(call => call.name === "fenrir_confirm_playbook_mfa"));
    });
    await test("incomplete provider token pair rejected", async () => {
        const { adapter } = fixture({ verification: { access_token: "fixture-upgraded" } });
        await denied(() => adapter.verify(session, FACTOR, "012345"), "provider_unavailable");
    });
    await test("different provider identity rejected", async () => {
        const { adapter } = fixture({ wrongUser: true });
        await denied(() => adapter.verify(session, FACTOR, "012345"), "authentication_required");
    });
    await test("provider success without AAL2 rejected", async () => {
        const { adapter } = fixture({ next: pending });
        await denied(() => adapter.verify(session, FACTOR, "012345"), "mfa_required");
    });
    await test("existing protected account receives upgraded session", async () => {
        const { adapter, calls } = fixture();
        const result = await adapter.verify(session, FACTOR, "012345");
        ok(result.access_token === "fixture-upgraded" && result.refresh_token === "fixture-refresh");
        ok(calls.some(call => call.options?.body?.challenge_id === CHALLENGE && call.options.body.code === "012345"));
    });
    await test("new factor must persist sticky requirement", async () => {
        const { adapter, calls } = fixture({ start: base, next: { ...upgraded, protected: false } });
        const result = await adapter.verify(session, NEW, "012345");
        ok(result.access_token === "fixture-upgraded");
        ok(calls.some(call => call.name === "fenrir_confirm_playbook_mfa" && call.token === "fixture-upgraded"));
    });
    await test("failed sticky confirmation blocks upgraded session", async () => {
        const { adapter } = fixture({ start: base, next: { ...upgraded, protected: false }, confirm: false });
        await denied(() => adapter.verify(session, NEW, "012345"), "policy_unavailable");
    });
    return tests;
}

const passed = await runTests();
console.log(passed.length + " mocked shared MFA adapter checks passed.");
