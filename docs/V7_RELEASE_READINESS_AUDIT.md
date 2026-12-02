# V7 release-readiness audit — 2026-12-01

## Scope and separation
- Accepted manual baseline: V7.1.35, 20/44 checks confirmed; five phone defects closed.
- Actual newer deployed baseline: V7.1.36, commit `202fb125968ec7208c2d5a3ccce315f59a0b8694`, deployment run 46780853511 (success); includes captain/alternate limits.
- This audit branch is not deployed. Production and staging deployment refs, schema, settings and existing data are not modified. Database inspection was read-only.
- Automated results on this branch must be checked independently of the manual acceptance count. No production approval is implied.

## Findings and dispositions

| ID | Priority | Finding | Disposition |
|---|---|---|---|
| AUD-01 | High | Request size checks buffered the entire body before rejecting streamed oversized payloads. | Candidate: shared bounded byte-stream decoder for auth, webhook and cloud routes; exact byte-limit and UTF-8 split tests. |
| AUD-02 | Medium | Some library queries relied only on RLS for ownership. | Candidate: explicit owner predicates on playbook/teams lists and active play reads; preserve RLS as primary control. |
| AUD-03 | High | Reusing a save request UUID with a different payload returns SQL 22023; Worker mapped this to a retryable storage error. | Candidate: classify exact conflict as HTTP 409 so recovery is retained instead of endlessly replaying a different payload. |
| AUD-04 | Medium | Permanently rejected 400/413 autosave could automatically retry the same unchanged snapshot indefinitely after clearing its journal. | Candidate: record rejected fingerprint; suppress automatic retry until edits change it, allow explicit retry and persist status with matching saved association. |
| AUD-05 | High before release | Direct authenticated table/RPC write paths do not necessarily enforce every Worker-only validation (e.g. captain/alternate limits); direct DML on own rows may bypass revision compare-and-swap. | Design database invariants and restricted write entrypoints, then test all legacy operations on disposable database. No blanket grant revocation or live migration. |
| AUD-06 | Medium | Supabase advisor: leaked-password protection disabled. | Enable if supported by plan; verify compromised-password rejection using synthetic credentials, never real passwords. |
| AUD-07 | Medium | Three foreign keys lack covering indexes. | Proposed index SQL below; test with representative data and migration plan. |
| AUD-08 | Medium | Lists cap at 100 playbooks/200 entries without pagination; users beyond those caps cannot browse all results. | Add stable cursor pagination to API and UI before unbounded library growth. |
| AUD-09 | Medium | Default playbook creation lacks durable request receipt: an interrupted creation can race/retry; a new play may be saved in another default book. | Test lost acknowledgments and use durable create idempotency/unique default identity. |
| AUD-10 | Medium | Save receipts and purged-ID tombstones persist without bounded growth; committed JSON version history also increases storage. | Preserve non-resurrection guarantee; design receipt retention/compaction with explicit client journal expiration and lifecycle policy, never remove tombstones casually. |
| AUD-11 | Medium | Browser device category is advisory; authenticated source JSON is delivered to phone. | Phone is playback-only in app/session policies, not a verified hardware boundary or content protection guarantee. Phase 4 players/parents need separate server-authorized playback representation. |
| AUD-12 | Medium | Each cloud request performs auth, session and entitlement checks; repeated draft updates/heartbeat may become costly at scale. | Measure Worker latency, Supabase p95, connection/CPU, RLS plans and request counts under controlled synthetic load. Do not weaken entitlement/revocation controls for performance. |
| AUD-13 | Medium | Protected editor HTML ~1.83 MB source; inline JS and CSS CSP allowances remain. | Profile startup/memory; modularize with bundling/hash/nonce CSP after acceptance, not an unreviewed rewrite. |
| AUD-14 | Medium | Cold-start offline remains unsupported; local storage quotas and device transfer recovery need real-browser verification. | Continue group 4; test crash, quota, storage blocked, lost acknowledgment and old-device stale writes. |
| AUD-15 | Medium | Legacy source migration files differ from live function definitions (e.g. save receipt replay deletion guard). | Export reviewed exact live definitions and reconstruct disposable staging schema, verify drift before cutover. No production schema copy yet. |
| AUD-16 | Low | Seven unused-index advisories are based on tiny staging workload. | Keep indexes until representative usage/EXPLAIN data supports removal. |

## Verified live staging checks
- 17 application/private tables inspected: all have RLS enabled; anonymous SELECT denied; three private tables have no client read/write grants.
- All 36 device policies on nine V7 tables are RESTRICTIVE (AND with ownership/entitlement policies); phone sessions cannot satisfy editing predicate. Privileged history routines explicitly check owner/editor and set empty search_path. Device RPC is not executable by anon/authenticated.
- Security advisor: three informational RLS-without-policy findings on backend-private sessions, receipts, purged IDs are intentional; one password warning. No ERROR-level findings in returned advisor report. This is not a penetration test.
- Cron: botd-trash-nightly active, 0 10 * * * (UTC).
- Aggregate snapshot: 3 active plays (22,594 stored content bytes), 0 archived plays, 3 committed versions (20,282 bytes), 4 receipts (640 bytes), 1 team profile (2,240 bytes). No play lacked its current committed version or a membership.
- These measurements represent small staging data, not load or capacity certification.

## Proposed index migration (not applied)
Review via Supabase migration workflow, assess locks, test query plans and run advisors:
```sql
create index if not exists botd_play_versions_authored_by_idx on public.botd_play_versions(authored_by);
create index if not exists botd_playbook_team_access_team_idx on public.botd_playbook_team_access(team_id);
create index if not exists entitlements_source_subscription_idx on public.entitlements(source_subscription_id);
```
For large live relations evaluate concurrent index creation outside a transaction. Do not remove existing indexes on unused-index advisories alone.

Advisor references:
- https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
- https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys
- https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy
- https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index

## Load and cost model (assumptions, not measured)
For 1,000 premium accounts, 100 plays/account, 5 committed versions/play, 100 KB average JSON before compression: 100,000 current plays (~10 GB) plus 500,000 versions (~50 GB), before indexes, backup, TOAST compression and other records. At 256 KiB cap the same scenario is ~157 GB decimal uncompressed content. Estimate actual cost from measured bytes and hosting plan, not this hypothetical ceiling. At 100 concurrent active devices with a 30-second heartbeat, ~3.3 heartbeats/sec; at 1,000 concurrent ~33.3/sec before editor heartbeats, auth, draft saves, billing and play reads. Actual call rates require traces. Test 10, 50, 100, 250 concurrent synthetic sessions in a separate environment, record p50/p95/p99, errors, Worker CPU/memory, DB query plans, locks, bytes and retries. No load test against active staging or production.

## Next acceptance and promotion gate
1. Run isolated CI: checksum, full npm check, dry-run staging build, dependency advisory report. Review any failures; no deployment credentials in audit workflow.
2. Review branch diff and migration design. Finish Group 4 offline manual tests on validated staging; then Group 5 history/forking and Group 6 trash; complete Group 8 final gate. Retest any candidate changes after explicitly authorized deployment.
3. Reconstruct a disposable database from ordered migrations. Test multi-account authorization (anon, unpaid, viewer, editor, revoked, expired; cross-account ids), direct DML and RPC guards, request replay same/different content, stale revision, archived and purged replay, version immutability, fork independence, leadership validation and purge under concurrency. All synthetic, rollback/cleanup.
4. Confirm current live staging migration parity, backup/restore procedures, storage quotas, rate limits, dependency audit, monitoring, Stripe test-mode billing, and incident response. Production remains V6.8.2 until explicit approval.
5. Before promotion, record exact accepted source, Cloudflare Worker version and routing, production commit, DB backup/restore drill, migration compatibility and fallback. Use guarded deployment procedure and exact source tree. Rollback by Worker version or Git revert; do not force-push. Database migrations require separate rollback plan and backups; schema changes may not be reversible by Worker rollback alone.

## Limitations
Audit pass is partial: code/catalog review and deterministic tests, not comprehensive pentest, browser memory profiling, live scalability benchmark or independent security certification. No live mutations, secret reads, production data inspection, user roster changes, actual concurrency stress, or automatic deploy. The next release decision depends on manual acceptance and reviewed candidate fixes.
