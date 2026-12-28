# Step 7 • Staging signup and fallback

R3 review only. Studio base 1e8dabad7c811db8ca969fea2e1e6e0582775445.
The review branch is a new candidate. Do not deploy the previous artifact expecting these controls.
No migrations, provider settings, permissions, Stripe changes or production rollout are included.

## Worker behavior

The legacy Studio signup and signup resend APIs reject all staging calls before reading account details. Production retains its existing flow. The staging shell hides those controls, including on old signup links. Cached clients get a server rejection.

Only the exact string 1 on all three switches allows Heimdall signup and code confirmation. Staging Wrangler config pins the signup switch to 0, including on redeployment. Check effective settings on each version. Opening registration needs a separately approved configuration. Signup permission is independent of adult identity permits and private profiles.

| Staging operation | FENRIR_SHARED_AUTH_REVIEW | FENRIR_BIFROST_FRONT_DOOR_REVIEW | FENRIR_SIGNUP_REVIEW |
| --- | --- | --- | --- |
| Sign in through Heimdall with signup closed | 1 | 1 | 0 |
| Close workshop entry while preserving assurance | 1 | 0 | 0 |
| Disposable registration exercise only | 1 | 1 | 1 |

The second row requires the shared database functions and compatible recovery configuration. Keep adult identity and private profile switches off during fallback. Do not revert to the old Worker with shared access rules installed. Its session view misreported pending MFA during rehearsal.

## Operator sequence

1. Record the current two Cloudflare versions, traffic, Access policies, all switch states, baseline recovery flag and Supabase Auth settings without copying credentials. Confirm a protected capture, a write drain covering clients and jobs, a time limit and a tested forward fix before applying approved artifacts.
2. Close signup at the provider before maintenance. Supabase Auth allows direct requests outside this Worker. Verify an approved disposable signup is rejected at the provider. The Worker cannot revoke links already issued by Supabase, end existing sessions, stop ordinary writes, or replace provider controls. Check outstanding confirmations and direct clients separately. Never infer a founder allowlist from a Worker switch.
3. Keep enrollment closed through migration and nine-schema capture and restore. Check grants, effective policies, identity permit restrictions, recovery, sessions, saved plays and retry deduplication. Test the recovery code path before depending on it. Never copy disposable flags or accounts into hosted staging.
4. Test closed signup with old and current tabs, explicit signup callbacks, existing sign-in and a pending factor. When isolating a failed release, stop writes and new entry, retain shared assurance on a compatible build, and verify the original user and play before retrying a save. Do not roll back the database over new writes. Reconcile them first. Resume scheduled jobs from the recorded settings and verify service health.
5. Keep provider signup closed unless separately approved. Founder-only registration requires provider-level eligibility enforcement or a pre-provisioned authorized account. The signup switch by itself is insufficient.

## Evidence and next check

Local checks passed on the reviewed changes. All 84 manifest files matched. npm run check included 39 Command Center and gate tests. Additional suites passed 30 MFA, 22 Worker, 12 recovery boundary, 26 front-door, 17 recovery adapter, 11 workspace and 12 signed-harness unit checks. The provider responses in these tests were simulated. The local shell logic passed 16 simulated state cases. The Chromium executable was unavailable. No hosted test or independent sign-off is claimed.

Next run the Academy disposable signed-session and browser rehearsal against this exact revision with signup explicitly enabled only in its temporary registration fixture. Verify the closed paths first. Previous signed results cover the parent revision only.
