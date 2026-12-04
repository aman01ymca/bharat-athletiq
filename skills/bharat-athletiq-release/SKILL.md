---
name: bharat-athletiq-release
description: Validate major Bharat AthletiQ pushes and releases. Use for changes to scout search, provider integration, record intake, identity checks, storage, public APIs, browser workflows or runtime dependencies.
---

# Bharat AthletiQ release playbook

Run from the ScoutIQ workspace with Node 24. The release check uses fictional fixtures, isolated SQLite, and embedded Postgres. It uses fixtures for Supabase Auth and Storage.

## Before a major push

- [ ] Review the diff for changed user journeys and contracts. Update this checklist if a workflow changed, and update the integration cases and golden labels where the intended outcome changed. Add a regression case for any fixed failure. Include links to the updated checks in the PR or release summary. If coverage still fits, record that it was reviewed.
- [ ] On a fresh checkout, run `npm ci` and `npx playwright install chromium`. Linux CI uses `npx playwright install --with-deps chromium`.
- [ ] Run `npm run check:release`. It builds the production bundle, runs server tests, scores the offline golden set, and exercises the built UI against the real HTTP API in Chromium.
- [ ] Verify every golden case passes. Read [the metric definitions](../../evals/README.md) when reviewing a score or changing a label. Check failures against source records and requirements before changing expectations.
- [ ] Review the coverage below for the affected paths. Exercise any changed edge case beyond current automation with a synthetic fixture and capture the observed result.
- [ ] Record unit and browser counts, golden scores, and any skipped or blocked checks. Resolve failed gates and rerun the full check before treating the push as ready. When a hosted GitHub repository is available, require the `Offline release checks` job before merging.

## Integration coverage to maintain

- **Discover and evidence** — Check ranked results, age/category/location filters, cutoff units, empty and ambiguous searches, and recovery after search errors. Open a ranked athlete, click a source link to the exact result, reload the evidence link and verify the shortlist and CSV export. Include a narrow viewport.
- **Scout chat** — Verify grounded summaries, follow-up refinements, reset, keyboard submission, and session-scoped prompt history. Run the hosted smoke check with the intended provider setting.
- **Athlete sign-in** — Verify public email-and-password signup, duplicate-account handling, staff-role isolation, and access to the upload portal. If an OTP channel is enabled, verify first-time enrollment, invalid or expired codes, and actual delivery to a controlled inbox or number.
- **Organizer intake** — Verify email-and-password registration and that a second organizer cannot list, read, publish or download the first organizer's jobs. Exercise manual entry, CSV and XLSX normalization, and document upload review. Edit invalid fields, confirm and retry publication, then verify the new result and its original row or page. Document tests should cover screenshot, text PDF and scanned PDF formats when extraction changes.
- **Athlete verification** — Exercise local OCR with synthetic Masked Aadhaar, passed and failed checks, missing proof, changed or mismatched marks, and guardian consent. Both outcomes must appear in Discover with a reason and the correct filter. A matched name must stay distinct from meet verification.
- **Public data and storage** — Check that contact, date of birth and ID data stay out of scout API responses, evidence and exports. Confirm athlete originals stay private. For schema changes, check an older isolated database before and after restart, including duplicate submission behavior.
- **Provider behavior** — Run the mocked tool and document contracts and fallback checks on every major push. For a planned live provider check, use explicitly authorized synthetic fixtures and record the exact model and extraction results separately. Treat offline green as evidence about the covered offline paths.
- **Hosted deployment** — Verify the anonymous catalog and intake denial on the default Vercel domain. Check that drafts and legacy private results are excluded from public search, newly public results have explicit uploader consent, and original files remain private. Exercise two organizer accounts and an athlete with synthetic records.

For the athlete upload and proof privacy checks, run [the live smoke script](../../scripts/verify-hosted-pilot.mjs) with `ATHLETIQ_SMOKE_URL`, `ATHLETIQ_SMOKE_STORAGE_URL`, a unique `ATHLETIQ_SMOKE_LABEL`, and `ATHLETIQ_SMOKE_{ATHLETE,SCOUT,ORGANIZER}_{EMAIL,PASSWORD}` set for disposable accounts. After the run, unpublish the synthetic results and revoke the temporary roles.

- Check that the landing page opens both role paths, athletes can upload, and scouts can search and open organizer intake. Refresh each path and check legacy workspace links.
