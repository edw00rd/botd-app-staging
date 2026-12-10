# FENRIR engineering instructions

For all contributors, including AI coding agents: read the applicable standards before modifying this repository.

- [Engineering Handbook](https://github.com/edw00rd/botd-cloudflare-ops/blob/review/platform-governance/docs/FENRIR-ENGINEERING-HANDBOOK.md)
- [Application Bootstrap and Release Checklist](https://github.com/edw00rd/botd-cloudflare-ops/blob/review/platform-governance/docs/FENRIR-APPLICATION-BOOTSTRAP.md)
- [Delivery Register](https://github.com/edw00rd/botd-cloudflare-ops/blob/review/platform-governance/docs/FENRIR-DELIVERY-REGISTER.md)
- [Code Readability and Documentation Standard](https://github.com/edw00rd/botd-cloudflare-ops/blob/review/platform-governance/docs/FENRIR-CODE-READABILITY.md)

Mandatory working rules:
1. Verify exact source, environment and deploy triggers before writes. Use isolated review branches, preserve existing data, never deploy production without exact-artifact approval.
2. Reuse accepted platform capabilities and app-specific authorization. Follow the specialist auth and database standards linked in the handbook. Do not confuse planned shared services with implemented ones.
3. Keep changed code human-readable. Document nontrivial functions with purpose, rationale, inputs/outputs, failure behavior and invariants where relevant. Explain non-obvious security, synchronization and business rules inline. Never expose credentials or personal data. Keep comments correct as code changes.
4. Keep formatting/comment-only changes separate from behavior changes where practical, validate diffs and tests, and do not rewrite unrelated code or historical applied migrations. Preserve checksums, versioning and generated assets.
5. Record acceptance evidence, limitations, decision rationale, deployment receipts and next actions in GitHub. Distinguish implemented, deployed and accepted. Do not treat AI review as independent security approval.
6. Keep current work scoped; defer speculative features and infrastructure. Do not waive security or privacy release gates.

## Scope control and agent handoff (mandatory)
- Start by reading the delivery register and repository-specific instructions, then inspect the current branch, latest relevant commits, open changes and test evidence. Identify the exact authorized work item, next incomplete step, dependencies and exclusions before editing. Do not restart an accepted phase or assume a previous agent's summary is current.
- Interpret "continue", "next step" and similar requests as continuation of the current documented work item, not permission to broaden the roadmap. Complete that bounded task and its necessary validation. Put unrelated defects, refactors and ideas in the backlog; do not silently implement them.
- Do not change approved architecture, replace a provider, invent an identity/billing system, add paid services, expand permissions, alter product behavior, introduce unnecessary dependencies, or change deployment targets without a documented rationale and explicit owner approval for that material scope change. Never weaken a control to get a test or connector to pass.
- Preserve accepted behavior and existing data. No wholesale rewrites, broad formatting sweeps, destructive migrations, force pushes, history rewriting, production changes or rollout activation as incidental work. Follow the established review and release gates.
- If a material blocker, conflicting policy, missing approval, or uncertain environment prevents safe progress, isolate and document it. Continue only independent, in-scope safe work; do not improvise an alternate architecture. After repeated failure with an approach, stop retrying blindly, inspect evidence and propose the smallest supported alternative.
- Before ending a work session, update the delivery register or linked work-item evidence with actual files/commits, migrations, tests run and their results, deployment/acceptance state, blockers, assumptions, deferred work and the single next actionable step. If unable to write the record, explicitly report that limitation. Never fabricate completion, deployment, tests or approvals.
- A new agent must be able to resume from GitHub without relying on private chat history. Keep current work status and policy references accurate, and do not copy stale status into multiple competing documents.

These are owner-requested standards committed for review; automated enforcement is not yet configured. If a linked policy is unavailable or conflicts with an existing reviewed release or security gate, stop the affected change and resolve the conflict before proceeding.
