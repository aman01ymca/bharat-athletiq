# Hosted Bharat AthletiQ

Vercel hosts the Vite frontend and the Express API. With no cloud configuration, the hosted app serves a public demo using fictional records and disables submission endpoints. The local app still uses SQLite and keeps its existing local workflows.

## Configure a free pilot

1. Use a Supabase Free project in Mumbai. Run [the hosted intake migration](../supabase/migrations/202612030001_hosted_intake.sql) in the project SQL Editor. It creates the private `athletiq` schema and private `performance-proof` bucket. Do not expose the schema in the Supabase Data API.
2. Keep anonymous Supabase Auth sign-in and direct Supabase signup off. The app handles athlete and organizer registration. Provision any existing private-catalog scout accounts or administrative accounts through the Auth admin API and assign roles in `app_metadata.athletiq_role`.
3. Connect the Supabase Marketplace resource and use its managed `POSTGRES_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`. For a direct Supabase project, set those Supabase keys and `BHARAT_DATABASE_URL` using the shared transaction pooler. Keep the values server-side and out of Git or chat. Once the migration and accounts are ready, set `BHARAT_PILOT_ENABLED=true` in the intended environment and redeploy.
4. Before using real data, complete the hosted smoke checks in [the release playbook](../skills/bharat-athletiq-release/SKILL.md) with synthetic records in the actual Vercel and Supabase projects.

Set `BHARAT_DATABASE_CA` to the PEM downloaded from the project's Supabase Database Settings under SSL configuration. Keep the certificate's original line breaks. The hosted client verifies the certificate chain and server hostname.

## Enable uploader self-registration

Set `BHARAT_ATHLETE_SIGNUP_ENABLED=true` and `BHARAT_ORGANIZER_SIGNUP_ENABLED=true` in Vercel Production, then redeploy. Both workspaces use the dedicated signup route and its Vercel rate limit. Registration sends no code or email. The email is a login identifier with no proof of mailbox ownership. Keep scout and admin roles restricted to trusted provisioning.

### Optional OTP setup

### Email OTP first

1. In Supabase Auth, configure custom SMTP with a verified sending address and leave email confirmation enabled. Supabase's built-in mailer is restricted to project team addresses. [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
2. In Auth email templates, put `{{ .Token }}` in **Confirm sign up** and **Magic Link or OTP**. Remove the default links from those two templates to use codes. Keep the code at six digits. [Passwordless email documentation](https://supabase.com/docs/guides/auth/auth-email-passwordless)
3. Enable **Allow new users to sign up** in Supabase, keep anonymous sign-in disabled, then set `BHARAT_OTP_EMAIL_ENABLED=true` in Vercel Production and redeploy. Use a test inbox you control to confirm first-time enrollment, return sign-in, and a private upload.

### Mobile OTP

1. Configure a Supabase-supported SMS provider for Indian numbers and review country-specific sender and template rules. Set project SMS rate and provider spending limits before enabling the channel. [Phone sign-in documentation](https://supabase.com/docs/guides/auth/phone-login)
2. Enable Supabase Phone auth for SMS, configure six-digit codes, then set `BHARAT_OTP_PHONE_ENABLED=true` and redeploy. Test with a number you control before sharing the flow.

After a verified code the server can enroll only an athlete account. Staff access continues to require a server-assigned role. Athletes should use the same email or number on subsequent visits. Email-to-phone account linking is outside this flow.

## Scout assistant

Discover keeps the latest five completed prompts in the browser session for refinements. Its summaries come from the retrieved competition records and linked evidence. The hosted default uses rules-based retrieval. To opt into the existing model integration for authenticated scouts and administrators, set `BHARAT_SCOUT_AI_ENABLED=true` and configure a server-side Sarvam or OpenAI key. Anonymous traffic uses the rules-based path.

## Pilot boundaries

- Discover requires no account. Public visitors see fictional sample records and results explicitly approved for public search at publication. Existing results with no public consent stay on the private scout catalog. In the upload workspace, organizers can see only their own jobs, drafts, and originals.
- Postgres holds drafts, private profiles and published result metadata. The bucket holds original competition proof privately. The API checks ownership before returning an organizer's original. Proof files, phone numbers, dates of birth and profile gender are outside the scout catalog.
- The hosted pilot accepts consenting adults and performance files up to 3 MB. It uses manual entry and CSV/XLSX import. For PDFs and screenshots, users upload competition proof and enter the result by hand. Hosted Aadhaar verification and live calls to Sarvam are disabled. The scout reads any unverified status and evidence metadata.
- The pilot starts with fictional competition records and an empty cloud submissions database. Review any existing local submissions and their consent before a separate migration. The source deployment excludes the local database, raw blueprint and local credentials.
- The managed Supabase Free project can pause with inactivity. Keep an export of any information you need to retain and handle requests to remove submissions, proofs and accounts together. Upgrade hosting when the project falls outside Vercel Hobby's personal/non-commercial terms.
