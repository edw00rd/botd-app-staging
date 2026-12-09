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

These are owner-requested standards committed for review; automated enforcement is not yet configured. If a linked policy is unavailable or conflicts with an existing reviewed release or security gate, stop the affected change and resolve the conflict before proceeding.
