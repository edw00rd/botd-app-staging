# Heimdall → Saikujō staging gate — review candidate

**Status:** implemented in isolated review; not deployed, enabled, independently approved, or hosted-tested. Both existing feature flags remain off. Base: `470002a6f52843a0056536e2f55b2b42573ed080`.

## Scope and rationale

- `/heimdall` serves the dedicated staging authentication screen, using the existing front-door provider adapter. A fresh verified GET redirects to `/saikujo`, which independently checks ordinary-session assurance on every GET/HEAD. Direct HTML aliases are guarded; the pages live in the Worker rather than public assets. Neither page exists in production or when either review flag is off.
- Existing legacy portal and application endpoints remain unchanged in behavior. Existing registration, MFA and recovery interfaces are linked, not replaced. Registration is not Yggdrasil enrollment; the existing Playbook-named assurance contract is reused, not represented as a finished app-neutral identity service.
- No role, license, canonical identity, household, personal data, application handoff, billing or historical event ledger is issued or displayed. No DNS, database, Cloudflare, payments, secrets, or account changes. The workshop is a functional navigation shell, not the eventual illustrated sanctuary.

## Verification

Local Node v24.24.0; actual pinned Worker and UI adapter, simulated provider and DOM only:
- `node --check src/worker.js` — pass.
- `node --test scripts/test-command-center.mjs scripts/test-heimdall-saikujo.mjs` — 25/25 pass (13 existing, 12 new); test cases cover flags, production, encoded aliases, signed-out/recovery/denied/MFA/policy failure, refresh rotation, origin and context conflicts, synthetic login → status → protected landing, stale response, sign-out and restored-page recheck.
- No real signed-token/provider, browser, or deployed end-to-end evidence; full release suite and independent review still required.

## Before hosted acceptance

Existing deployment hold remains in force. Obtain fresh recovery/restore evidence, finish the disposable real signed-token and browser acceptance, verify all release checks and exact artifact provenance and obtain exact-artifact approval for the ordered staging migration and rollout per FENRIR release policy. Do not enable flags or deploy merely because local synthetic cases pass. Confirm the existing MFA/recovery continuation and legacy registration flow against the real provider; standalone canonical enrollment is a separate follow-on.

**Next action:** run the existing signed acceptance harness in its documented disposable environment, adding the two new page routes to the hosted/browser acceptance matrix. After authorized staging rollout, the owner personally creates/signs into a test account through Heimdall and confirms entry, reload, MFA/recovery as applicable, and logout in Saikujō. Academy, Playbook Studio, purchases and household enrollment follow only after the gate is accepted.
