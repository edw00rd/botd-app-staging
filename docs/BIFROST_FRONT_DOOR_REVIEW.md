# Operation Unified Identity — Bifröst front door

Copyright © 2026 FENRIR LLC. All rights reserved.
December 20, 2026 Pacific. R3 review candidate; not deployed, accepted or an
enrollment approval.

## Intended user journey

1. Enter the existing private staging Access boundary at
   https://staging.botdhockey.com/command-center.
2. Check sign-in. If the portal has no existing credential and Heimdall's
   reviewed entry is enabled, enter the existing B.O.T.D. email/password here.
3. Heimdall accepts or denies the same existing password grant; required MFA
   continues in the existing Playbook security UI. Recovery uses the existing
   dedicated recovery page. Return to Command Center and check sign-in.
4. Once verified, the portal observes this origin's session. Playbook Studio
   continues to enforce its own device, ownership and entitlement checks.
   Academy navigation remains separate; no claim of cross-origin SSO.
5. Next slice, after pinned identity prerequisites: self-only canonical adult
   identity read, then private profile editing. Enroll the founder's existing
   person through the reviewed permit workflow, not email matching. Preserve
   all existing app record IDs/history. The separate family enrollment and
   guardian authority remain held; lineage is provenance, not authorization.

This provides a smaller useful handhold without exposing family data, requiring
payment, provisioning a new account, or substituting Access for app auth.
The existing Command Center review.1 deployment is unaffected.

## Implementation

Base: Playbook review/bifrost-command-center-foundation
be2ed532ce89010af18ed2db7df48a5aca3834b3, verified from Git tree
3f41229836857dd20c1757f2248b9552907fc776. The old deployment-only portal
and separate review.2 presentation candidate are not deployable auth baselines.
Carry the latter's explicit session-scope UX forward; do not replace the deployed
editor with an unverified review artifact. No existing workflow changes.

- GET /api/bifrost/front-door: when disabled, minimal disabled state; otherwise
  signed-out, verified, mfa-pending, denied, recovery or session-unavailable.
  Uses existing resolver and shared assurance, with no account identifier, role,
  entitlement, family data or new database function. Existing assurance may
  confirm sticky MFA as designed; this is not a pure read-only SQL promise.
- POST /api/bifrost/front-door: requires exact staging origin, JSON, and no existing
  ordinary or recovery credentials. Delegates to existing handleSignin, which
  uses provider password authentication and current assurance, then existing
  Secure HttpOnly host-only cookies. Does not accept a user ID or role assertion.
  Existing sign-in provider rate limits and app security controls are unchanged.
- Both shared review and independently default-off
  FENRIR_BIFROST_FRONT_DOOR_REVIEW=1 are necessary. No flag is configured or
  activated. Production returns 404 for this route; production's existing
  shared-review prohibition remains. Disabled or failed status cannot reveal
  the credential form. Legacy session checker remains available when disabled.
- In-page controller serializes requests, clears passwords, invalidates stale
  display on hide/history traversal, uses only fixed same-origin paths and
  follows successful or failed POST with a fresh status check. Lost reply
  requires deliberate status recheck; no automatic password replay. Never
  treat client UI state as permission. Form inputs are disabled and unnamed
  in the static HTML so no script-free credential submission occurs.
- Current-cookie POST refusal protects against ordinary sequential stale-tab
  switches; simultaneous requests in different tabs may still race. This
  candidate does not establish cross-tab refresh/login safety. Verify real
  concurrent browser sessions, expiry and revocation before enabling.
  Expired/unavailable existing credentials must be resolved via the established
  app flow; the portal will not silently clear them.

## Local validation

Exact input tree checked for local code, manifest and workflow files used.
All five base workflow triggers reviewed; new review branch not matched.
No runner dispatched, no hosted Auth, no live data and no additional paid
service. Mock provider values are synthetic only.

- 13 portal/router/DOM tests PASS.
- 26 new front-door Worker checks PASS (gate, environment, origin, media type,
  session replacement, recovery, signed-out, MFA pending, denied, normal
  password and AAL2 branches, wrong password/subject, provider/policy outage).
  An initial test incorrectly expected HTTP 400 for invalid credentials;
  existing Worker maps this to 401, verified and corrected test only.
- 22 earlier Worker/interface + 12 recovery Worker checks PASS.
- 30 existing MFA adapter, 17 recovery adapter, 11 workspace checkpoint checks
  PASS. Full npm run check PASS. All tests use simulated transport.
- Local browser test recipe included. Python syntax check PASS; attempted
  Playwright Chromium launch could not run because the installed launcher
  points to a missing executable. No browser test cases ran. No actual
  Safari or PWA test, real signed-provider test for this slice, Wrangler dry
  build, hosted test, or independence claim.

## Release and rollback

This is a new auth entry point (R3); pinned Heimdall waiver does not automatically
cover this slice. No changes to provider, migrations, Cloudflare policy, roles,
billing, deployment workflows or data. No extra dependencies in runtime.
Confirm source/active-build provenance, current hosted migration/ACL parity,
Mímir verified fresh protected pre-change recovery point, and coordinated
Heimdall/Yggdrasil rollout. Reconcile the portal changes onto the exact reviewed
compatible serving artifact. Test a disposable signed session across both
clients, MFA, recovery, browser/PWA navigation, refusal of revoked/scoped
sessions, direct APIs, multi-tab race and offline journal preservation. Resolve
review and cost gates; keep both flags off in actual staging until acceptance.
If disabled or failed, retain existing app entry points; disable only the new
front-door flag and revert this slice if required. No profile data to roll back.

Supabase supports OAuth 2.1/OIDC authorization code with PKCE, but the server
feature is documented as public beta as of Dec 20. Real SSO is a separate
provider-supported compatibility spike: determine hosted availability,
free-tier impact, provider session/AMR, MFA and revocation behavior, scoped
client identities, callbacks and app-local sessions. Do not enable OAuth
server or copy refresh tokens across subdomains.
References:
- https://supabase.com/docs/guides/auth/sessions
- https://supabase.com/docs/guides/auth/signout
- https://supabase.com/docs/guides/auth/oauth-server/oauth-flows
- https://supabase.com/features/oauth2-1-server

Next: run signed disposable front-door/browser acceptance on a working local
Chromium/Supabase-compatible stack and compare the existing authenticated
provider subject to the reviewed Yggdrasil adult registry link; add the
self-only read API only after its authority and revocation contract is tested.
Do not create real identities before the pinned release gate.
