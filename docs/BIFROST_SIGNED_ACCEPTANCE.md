# Bifröst — signed front-door acceptance recipe

Copyright © 2026 FENRIR LLC. All rights reserved. December 20, 2026 Pacific.
Review-only. No hosted rollout authorization.

## Why this checkpoint exists

The front-door candidate at Playbook commit
`2cf642869f1e4e33be029e5cf415dc67ae45a083` already passes simulated Worker
and UI tests. This addition is a test harness, not a new implementation or
schema migration. Actual request authenticity must be demonstrated using
provider-issued JWTs and the exact reviewed Heimdall protection before a
real family is connected. Same provider subject is not the same as SSO;
application-scoped permissions still apply. No role or payment is created.

## Established disposable replay

Use a disposable Linux/Docker environment (not Mímir, not hosted Supabase).
Follow the exact reviewed Academy
[Heimdall signed workflow](https://github.com/edw00rd/botd-academy/blob/3740088720d35655689ddfe60eec9aa4261ec99d/.github/workflows/heimdall-signed.yml)
at commit `3740088720d35655689ddfe60eec9aa4261ec99d`, blob
`9ec97093b991ea24fd14b8bdb2139eeb5ee408b2`. Its steps pin Playbook history to
`e2665a582f08909a93ce54041965c39b21fc1800`, Supabase CLI 2.122.1, replay all
68 recorded migrations, configure local TOTP and recovery, install the four
review SQL bodies and reviewed Yggdrasil registry/enrollment on the isolated
database, disable scheduled jobs, and reconnect only the disposable network.
Use fresh fictional fixtures only; never restore real staging data into this
lab. No hosted project link or remote database URL, no real account keys,
no deployment secrets. The existing workflow itself is unchanged.

Run a **separate fresh replay** through the step “Apply reviewed additive
assurance and neutralize scheduled jobs before reconnect.” This harness must
run before the standard signed fixtures populate the disposable DB. Do not
silently change the empty-data preflight to share a populated test database.
Use the exact local project directory named `fenrir-disposable`; do not
run this on Mímir or any existing hosted application system.

After provider readiness, with Node 24 in the same local environment and
the new Playbook review checkout at its verified commit:

```sh
# In the fresh, unlinked CLI project, with an operator-owned private temp path:
umask 077
supabase status -o env > "$RUNNER_TEMP/fenrir-local-auth.env" 2>/dev/null
# From the verified Playbook checkout:
sha256sum -c SHA256SUMS.txt
node --test scripts/test-bifrost-signed-harness.mjs
node scripts/test-bifrost-front-door-signed.mjs --disposable-only "$RUNNER_TEMP/fenrir-local-auth.env"
```

Use the reviewed workflow's local-only cleanup step on completion/failure.
Stop and inspect sanitized failure labels, not raw provider responses.
Do not repeat a run against a populated fixture. No new CI trigger or
runner has been dispatched. If a future GitHub Actions run is selected,
check included minutes, spending controls, runner timeout, source and
permission scope first; no intentional cost or permissions expansion.

## Boundary and expected coverage

- Same unmodified Worker logic except its HTML asset import adapted to Node;
  pin production source check/manifest; use staging canonical URL only in
  the *synthetic request object*. Outbound transport accepts only exact
  Auth/assurance routes, remaps to the local provider, forbids redirects,
  preserves actual bearer tokens, and substitutes only the synthetic
  publishable key for the local anonymous key.
- Docker must use a Unix socket, exact disposable DB and gateway containers,
  expected network, API port, empty people/athletes/auth rows and inactive
  scheduled jobs. Fixture service-role key is never passed into Worker.
- Signed-out, default-off, foreign origin, wrong password, real password
  session cookies and minimal no-store status, identity coherence across
  Worker and provider, existing-session replacement refusal, actual Academy
  ordinary account-session RPC using the same provider-issued token with
  a synthetic pilot grant, TOTP upgrade, sticky MFA, direct resource denial,
  provider sign-out/revocation, separate account.
- Output labels only; no tokens, account IDs, password, OTP or raw responses.
  Cookie attributes checked using a simulated jar, not browser enforcement.
- Separate browser test, multi-tab simultaneous race, refresh races,
  recovery flow, training-scope and child denial across the new entry,
  Safari/PWA handoffs, cross-origin SSO, exact build provenance and
  coordinated staged rollout remain acceptance work. Existing Heimdall
  acceptance remains evidence for its own pinned scope only.
- No live profile provisioning; no canonical profile write or read ACL
  changes, no real Yggdrasil records or guardian grants.

## Executed now

12/12 offline harness tests passed (outbound allowlist, key mapping, local
status only, unexpected method/key denial, SHA-1 TOTP test vector). Signed
script parses; no-argument guard returned 1; explicit disposable invocation
refused before reading keys because Docker is unavailable. Actual signed
cases were **not run**. Prior browser test still cannot execute: missing
Chromium binary in this execution environment. No live changes or additional
expense initiated. No changes to release flags or runtime files.

## Next action

Execute the signed recipe on the disposable stack, then run actual browser
acceptance and reconcile release prerequisites. Keep staging flags disabled.
For canonical adult profile work, use the existing reviewed identity link
and self-only server-side authenticated context, not a new account or email
match. Mímir protected fresh pre-migration backup evidence and Vanaheim
kernel acceptance remain separate deployment blockers; never use the backup
host as an app lab.
