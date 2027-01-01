# Heimdall and the Mímir Archive lab

Based on staging a58013265132586b63aa5855afd6817334acecc5, Cloudflare version 72b6cf05-1763-4400-a03a-c19dd393f275, ops run 52549274606. Restore that version to roll back the browser integration. Preserve lab D1 and machine enrollment.

Keep Cloudflare Access on staging.botdhockey.com. Use /heimdall and the owner-only Saikujō card, or /saikujo/archive/unlock after sign-in. The existing session and MFA endpoints perform enrollment and verification. Enrolling a factor protects the shared staging account. Store it in your authenticator and keep the setup key private. A stale session may require signing out and signing in again. Never use recovery cookies for Archive access.

Only the designated staging owner may open the Archive with verified, protected AAL2. Approval also checks freshness, origin, session, draft, generation on submission and the single-use five-minute ticket. Initial six registrations are editable examples. No automatic submission. No real backups, timers, retention enforcement or alert delivery. Manual polls can appear offline after three minutes. Keep MIMIR_KEYS exclusively on the dedicated machine Worker. Do not enable the timer as part of a UI release.

Run npm run check and npm run build:staging. Use only the isolated staging source and the private ops deployment workflow. Never promote this lab to production.
