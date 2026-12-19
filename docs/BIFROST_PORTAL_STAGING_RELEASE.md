# Bifröst portal staging-only release candidate
Copyright © 2026 FENRIR LLC. All rights reserved.
2026-12-19 | Release candidate, not a production authorization.

## Scope
Transfer only the reviewed additive Command Center route and assets from be2ed532ce89010af18ed2db7df48a5aca3834b3 onto the **currently serving** Playbook baseline V7.1.42 at 18995cd7d1240a1346fd3c169aa1cdcd1c056f94. The held MFA/recovery/identity rollout and Academy app remain unchanged. No new credentials, login flow, session authority, paid entitlement, user data, database migration, or identity linking. The explicit same-origin status check is presentation only; each app handles its existing login and authorization. Canonical person/relationship services are not connected. Keep Playbook root and editor untouched, provide direct /command-center.

## Source and recovery evidence
Historical Actions deploy run 46984350149 verified source commit 18995cd7d1240a1346fd3c169aa1cdcd1c056f94 and Worker version 9bb67467-c5a7-410e-be93-d9d6092b069c. Fresh read-only preflight 50556312601, job 155996391137, confirmed deployment 1d6f9560-ccb7-4eca-8fa2-7c543e6228ce, that exact version serving 100%, staging host mapping with no alternative custom domains, workers.dev and previews disabled and six sampled routes challenged by Access. Retain previous version/source as rollback; verify existing staging control plane immediately before deployment and post-deploy exact active version.

Only reviewed dev toolchain pin Wrangler 4.173.1 and matching lock from the existing tested dependency review are transferred in addition to the portal/test changes. Prior dependency review demonstrated the older Wrangler version's known dev transitive advisory and zero audit findings at scan time after pin; no runtime dependencies added. Review release CI reruns the full check, known high/critical advisory gate and staging dry build. The patch changes no deployed auth or billing policy and does not release the held branch. No production deployment or new paid service. Revert only the portal candidate or roll back to the prior known version on staging if the new route or existing app regresses. Real Safari acceptance and actual deployment receipt still required.

Initial release-base fixture caught that the older serving asset helper did not honor its no-store option. Added the narrowly scoped existing option check (only the new portal passes it) and reran the unchanged route test. No other public cache behavior changed.
