# Bifröst Command Center — explicit session scope

Copyright © 2026 FENRIR LLC. All rights reserved. December 20, 2026 Pacific.

## Scope and acceptance

Candidate R1 presentation-only review based on the deployed portal source
0ed09238ab0658540dbdbe03013a1b594a7b5938. It is a separate non-deploying
branch, with no Worker, API, deployment workflow, schema, provider, role,
or payment changes. The earlier portal remains accepted for its limited
same-host iPhone recognition and Playbook navigation scope.

The owner wants a unified Command Center. While shared identity is held,
the current browser's existing Playbook sign-in observation is displayed
separately from Academy's independent sign-in and the pending Yggdrasil
connection. Labels expose no account identifier or family data.
An explicit click still performs the existing same-origin session GET.
No client role, entitlement, guardian grant or authentication decision is
derived. Recovery and MFA pending responses retain their limited status.
Malformed and failed responses display unavailable. Hidden pages and
history navigation invalidate displayed observations, including in-flight
responses; users can recheck when they return. The display does not
guarantee a live session remains active after observation.

The actual baseline Worker returns ok, authenticated, public user, and
recovery. It does not establish shared assurance or return Academy
status. The compatibility adapter handles the reviewed future MFA flags
as display-only values. App links remain fixed and all apps enforce their
own authorization. The account tiles remain informational and unconnected.

## Evidence and limits

The source files used by the local app check matched the release tree
before changes. Existing npm run check and all eleven portal tests passed
in local Node with fictional inputs, including old response after a new
check, visibility change, recovery, malformed states, transport retry and
private-field suppression. Browser rendering and actual Safari/Academy
acceptance of this candidate are untested. No CI, deployment or live
identity claims. No extra dependency or infrastructure requested.

## Next action and rollback

Owner may verify the existing staged Academy navigation from the portal
on iPhone without starting training or changing an identity. This is
independent of the new presentation candidate. Verify reviewed artifact
and run normal staging review checks before releasing the candidate.
No real family or shared status integration until Heimdall and the
Yggdrasil commercial and permission boundaries are established by the
existing staged path. Revert only this isolated presentation change to
restore review.1. No data rollback is needed.
