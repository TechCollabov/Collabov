# Monitoring and load testing

## What is monitored

| Signal | Where it is recorded | Target |
|---|---|---|
| Site up, database answering, queues flowing | `gov.health()`, checked every 10 minutes by `.github/workflows/uptime.yml` | status `ok` |
| Page loads (real users) | `gov.perf_samples`, kind `page_load` | 95% under 2 s |
| API reads and writes (20% sample of real users) | `gov.perf_samples`, kinds `api_read`, `api_write` | 95% under 500 ms |
| Uncaught errors in the app | `gov.client_errors` | none recurring |
| Notification emails | `gov.email_outbox` | all sent within 2 minutes |
| Contract extraction | `gov.documents.extraction_status` | done within 10 minutes |

Collabov staff see all of this in **Service health** (`/app/platform/health`).

Nothing recorded identifies a person: error messages are scrubbed of emails,
record IDs, tokens and numbers. Screen paths have IDs replaced by `:id`.
Errors are kept 90 days and timings 30 days; the daily job purges older rows.

`gov.health()` reports `degraded` when the oldest unsent email has waited
over 15 minutes or a contract extraction has been stuck for over 30 minutes.

## When the uptime check fails

1. Open the failed **Uptime** run in GitHub Actions. The log shows which step failed.
2. **Site loads failed:** check the Render dashboard for the `collabov` service (deploy status, logs).
3. **Health is `degraded`:**
   - Email queue: check the `send-email` edge function logs, and that the Resend secrets are set.
   - Extraction stuck: check the `extract-contract` function logs, and that `ANTHROPIC_API_KEY` is set.
4. **Health unreachable:** check the Supabase project status page and the API logs.

## Load testing

Run load tests against **staging** only. Both scripts refuse the production project.

1. Seed staging once. The service role key comes from the staging project's API settings. Keep it in your shell; never commit it.
   ```bash
   export LOAD_SUPABASE_URL=https://xbiomurnctyasebqedtt.supabase.co
   export LOAD_ANON_KEY=<staging anon key>
   export LOAD_SERVICE_ROLE_KEY=<staging service role key>
   export LOAD_PASSWORD=<a password for the load-test users>
   node scripts/load/seed.mjs --users=10 --suppliers=40 --engagements=200

   Every account needs MFA, so the seed also sets up an authenticator for each
   load-test user and keeps the secrets in `scripts/load/.mfa-secrets.json`
   (ignored by git). `run.mjs` reads that file to complete the code step.
   ```
2. Run the load test with the `LOAD_USERS` line the seed printed:
   ```bash
   LOAD_USERS=loadtest+1@example.com,... node scripts/load/run.mjs --vus=50 --duration=120
   ```
   Options:
   - `--vus`: concurrent users.
   - `--duration`: seconds.
   - `--think-ms`: pause between calls.
   - `--p95-ms`: threshold, default 500.
   - `--max-error-pct`: threshold, default 1.

   The run exits with code 1 when a threshold is missed.

`--smoke` against production is allowed only as a check of the runner itself. It is capped at 2 users for 30 seconds.

Remove the load-test users afterwards in the staging Auth dashboard (search `loadtest+`). Deleting a user's organisation removes its data.
