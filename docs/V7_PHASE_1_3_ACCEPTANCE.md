# Phase 1–3 hardening and acceptance gate

Baseline: staging commit f8f37a266195153216c15337eb31eb8634ae1fa8; successful deployment run 46611530703. Production remains unchanged.

## Step 1 — Offline synchronization
- [x] Candidate: preserve already verified shell workspace on transient network transport loss; explicit denial, initial access failure, session transfer and editing authorization still fail closed.
- [ ] Verify direct protected-editor heartbeat behavior; confirm reconnect and revoked-session cases on two actual devices.
- [ ] Verify recovery snapshot and association after offline reload; offline cold-start is not yet supported.
- [ ] Handle new unsaved play creation and ambiguous/lost save acknowledgments without duplicate plays or silent overwrites.
- [ ] Test storage exhaustion, retry pacing, and account switch isolation.

## Step 2 — Version history and recovery
- [ ] Owner-only archive/trash listing, archive/restore with revision CAS, retained playbook membership and immutable history.
- [ ] No hard delete until separately designed retention policy; restore never overwrites another play.
- [ ] Cross-account, viewer-mode, stale revision, duplicate restore, and archived-record access tests.
- [ ] Verify existing draft saves do not create committed versions; explicit Save and historical restore do.

## Step 3 — Acceptance
- [ ] Full npm run check, checksum validation, staging dry-run and guarded staging deployment.
- [ ] Browser acceptance on desktop/iPad; offline edit for longer than heartbeat interval, reconnect, conflict, transfer, reload, cross-account isolation, archive/restore, legacy drill import, and version history.
- [ ] Record reproducible results and remaining defects; no production promotion or Phase 4 implementation until acceptance.

## Step 4 — Team collaboration
- [ ] Begin only after Phase 1–3 acceptance; design owner, head coach, assistant coach, player and parent permissions with server-side enforcement. Players receive playback access, not editable source JSON.

## V7.1.31 implementation notes
- Additive staging migration 20261201194515: transactional request receipts and revision-safe archive/restore. Synthetic two-account database test passed within a rolled-back transaction (receipt replay, version commit, copy lineage, archive membership, stale restore and owner isolation).
- Source candidate implements account-local durable pending save, retry, and Recently Deleted. Cold-start offline and live multi-device acceptance remain outstanding; no permanent deletion or automatic expiry.
