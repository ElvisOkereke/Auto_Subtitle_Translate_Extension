# Hosted translation proxy (subscriptions)

Lets signed-in subscribers use context-aware translation from the extension
without their own API keys. It reuses the extension's engine code
(`src/translation/`) with the service's DeepL and Anthropic keys, meters every
request against the plan's monthly budget (`src/plans.ts`, derived in
[docs/pricing.md](../docs/pricing.md)), and takes payments with Stripe.

It also serves the **website** (`web/` pages, `src/site/` scripts, built by
`npm run web:build` into `server/dist/site`; served by `src/site.ts` with a
strict content security policy): landing page and pricing at `/`, `/account`
(sign in with the emailed code, hours left, subscribe, manage), `/privacy`,
`/terms`, and `/billing/done` (where Stripe returns). One domain serves both.

```bash
npm run server:test     # unit/integration tests (in-process, fakes for Stripe/Anthropic/DeepL/email)
npm run server:build    # bundles server/dist/main.js and server/dist/admin.js
DEV_OUTBOX=1 ADMIN_TOKEN=dev npm run server:dev   # local server on :8080, login codes at /dev/outbox?email=...
```

## API (all JSON)

| Route | Auth | Purpose |
|---|---|---|
| `POST /v1/auth/start {email}` | — | email a 6-digit code (10 min; 3 codes/15 min per email, 20/hour per IP) |
| `POST /v1/auth/verify {email, code}` | — | `{ token }` (bearer, 90 days) |
| `POST /v1/auth/signout`, `/v1/auth/signout-all` | bearer | revoke this / every session |
| `GET /v1/me` | bearer | plan, status, month usage and budget, `warn`/`exhausted` |
| `POST /v1/translate/fast` | bearer + subscription | DeepL, one line with neighbouring lines |
| `POST /v1/translate/batch` | bearer + subscription | Claude, ≤ 16 lines with video context, topic, glossary |
| `POST /v1/translate/topic` | bearer + subscription | Claude topic summary + starting glossary |
| `POST /v1/billing/checkout {plan}` | bearer | Stripe Checkout URL (`standard` / `premium`) |
| `POST /v1/billing/portal` | bearer | Stripe Customer Portal URL |
| `POST /v1/stripe/webhook` | Stripe signature | sets the subscription flag |
| `POST /v1/admin/plan {email, plan, status?}` | `x-admin-token` | set the flag by hand |

Errors: `401 unauthorized`, `402 not_subscribed | budget_exhausted`,
`429 rate_limited`, `400 bad_request`, `413` (body > 64 KB), `502 upstream`.

## Environment

| Variable | Required | |
|---|---|---|
| `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_BASE_URL` for a gateway) | yes | Claude |
| `DEEPL_API_KEY` (`DEEPL_ENDPOINT` optional) | yes | fast tier |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_STANDARD`, `STRIPE_PRICE_PREMIUM` | for billing | |
| `RESEND_API_KEY`, `MAIL_FROM` | for login email | without them codes stay in memory (dev only) |
| `ADMIN_TOKEN` | to use `/v1/admin/plan` | empty = endpoint disabled |
| `PUBLIC_URL` | yes | https URL of this server (Stripe return pages) |
| `TRUST_PROXY_HOPS` | yes behind a proxy | `1` behind Caddy (set by the deploy); client IPs for rate limits |
| `DB_PATH`, `PORT` | | default `app.db`, `8080` |
| `DEV_OUTBOX=1` | dev/test only | serves `/dev/outbox` — never in production |

## Manual subscription flag

```bash
DB_PATH=/data/app.db node server/dist/admin.js set-plan friend@example.com premium  # or: free | standard
curl -X POST "$PUBLIC_URL/v1/admin/plan" -H "x-admin-token: $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"email":"friend@example.com","plan":"premium"}'
```

## Deploy (Google Compute Engine VM) — checklist

**Shortcut:** with `STRIPE_SECRET_KEY`, `RESEND_API_KEY`, `ANTHROPIC_SERVICE_KEY`
and `DEEPL_API_KEY` in `.env`, `npx tsx server/deploy/setup.ts --project <id>
--domain <domain|sslip>` does steps 1 and 4: the Stripe product, both prices, a
Customer Portal configuration (plan switching, cancel at period end) and the
webhook, then every `ast-*` secret (values never printed). Then run step 5.

One small VM (e2-small) with a persistent disk for SQLite, the proxy container
behind Caddy (automatic HTTPS), secrets from Secret Manager. (Not Cloud Run: its
Cloud Storage volumes don't lock files and can lose concurrent SQLite writes, and
a rollout can briefly run two writers.)

1. **Stripe** (test mode first): one product with two monthly prices ($9.99
   standard, $19.99 premium); note the price ids. Enable the Customer Portal with plan
   switching (upgrades go through the portal; a second checkout is refused). Add a
   webhook endpoint `https://<domain>/v1/stripe/webhook` with events
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, `customer.subscription.created`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.payment_failed`; note the signing secret.
2. **Resend**: verify the sending domain; create an API key.
3. **Anthropic / DeepL**: service API keys (DeepL API Pro for per-character pricing).
4. **Secrets** (Secret Manager): `ast-anthropic-key`, `ast-deepl-key`,
   `ast-stripe-secret`, `ast-stripe-webhook`, `ast-stripe-price-standard`,
   `ast-stripe-price-premium`, `ast-stripe-portal` (portal configuration id), `ast-resend-key`, `ast-mail-from`, `ast-admin-token`
   (32+ random characters) — e.g.
   `printf %s "$VALUE" | gcloud secrets create ast-deepl-key --data-file=-`.
   `gce.sh` creates a dedicated `ast-proxy` service account with read access to
   just these secrets and the image repository; containers on the VM can't reach
   the metadata server.
5. **Deploy**: `PROJECT=… ZONE=us-central1-a DOMAIN=translucent.example server/deploy/gce.sh`,
   then point the domain's A record at the printed IP (Caddy fetches the
   certificate). Re-run the script to roll out a new build.
   **Testing without a domain (free):** `DOMAIN=sslip MACHINE_TYPE=e2-micro
   DISK_TYPE=pd-standard` serves the site at `https://<ip-with-dashes>.sslip.io`
   from GCP's always-free VM. Sign-in emails then come from Resend's test
   sender (`MAIL_FROM=Translucent <onboarding@resend.dev>`), which only delivers
   to the Resend account's own address: fine for testing, not for customers.
6. **Extension**: set `DEFAULT_SERVER_URL` in `src/settings.ts` to
   `https://<domain>` — while it is `https://proxy.invalid` the account section
   and Subscription options stay hidden — then rebuild and publish.
7. **Check**: sign in from the popup, subscribe with a Stripe test card
   (4242 4242 4242 4242), translate a video, see usage in the popup.
8. **Backups**: snapshot the data disk on a schedule
   (`gcloud compute resource-policies create snapshot-schedule …`).

**Operating the VM** (the stack lives in root-owned `/opt/ast-proxy`):

```bash
gcloud compute ssh ast-proxy --zone us-central1-a --command 'sudo sh -c "docker logs --tail 50 \$(docker ps -qf name=proxy-proxy)"'
# operator CLI inside the container: set-plan <email> <plan>, or session <email>
# (prints a sign-in token, for checking a deployment without its inbox)
gcloud compute ssh ast-proxy --zone us-central1-a --command 'sudo sh -c "docker exec \$(docker ps -qf name=proxy-proxy) node admin.js session you@example.com"'
```

(`docker compose exec` there needs the IMAGE/DOMAIN variables; `docker exec`
doesn't.) **Checking a deployment end to end** (Stripe test mode: pays with
the 4242 test card, waits for the webhook, one real Claude request, then the
real extension translating through it):
`E2E_SITE_URL=https://<domain> E2E_SITE_TOKEN=<token from session> E2E_SITE_DELETE_TOKEN=<token for a second account> E2E_BROWSER=chrome npx playwright test --project=deployed`.
The subscribed account stays subscribed between runs: Stripe shows an invisible
hCaptcha to repeated automated checkouts (installed Chrome gets through more often).

Lessons from the first deploy: the Customer Portal can only switch between
*products* (setup.ts makes one per plan); on a brand-new project Cloud Build
fails with "Caller does not have required permission" until its service
identity exists (`gcloud beta services identity create --service=cloudbuild.googleapis.com`);
Resend's test sender delivers only to the Resend account's own address.

Behind an extra load balancer in front of Caddy, set `TRUST_PROXY_HOPS=2`.
Scaling past one VM: move the repository (`src/db.ts`) to Postgres (Cloud SQL)
and the in-flight counters to the database or Redis.
