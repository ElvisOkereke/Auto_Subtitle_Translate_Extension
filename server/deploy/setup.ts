// One-time (re-runnable) setup before server/deploy/gce.sh: Stripe products,
// prices, Customer Portal and webhook, then every ast-* secret in Secret Manager.
// Secret values go from .env / Stripe straight to `gcloud` on stdin: none is printed.
//
//   npx tsx server/deploy/setup.ts --project translucent-cloud-project --domain sslip
//
// .env needs: STRIPE_SECRET_KEY (sk_test_... for testing), RESEND_API_KEY,
// ANTHROPIC_SERVICE_KEY (a direct sk-ant- key, or a gateway key with
// ANTHROPIC_BASE_URL set: it is then sent to the gateway as a Bearer token), DEEPL_API_KEY.
// Optional: MAIL_FROM (default: Resend's test sender, which only delivers to
// the Resend account's own address).
// --gmail <address> with GMAIL_APP_PASS in .env: sign-in codes are sent from that
// Gmail account over SMTP (free, no domain; spaces in the app password are fine).
// The login is checked before anything is stored.
// --domain sslip reserves the VM's static IP (the same one gce.sh uses) and uses
// <ip>.sslip.io; or pass a real domain.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import nodemailer from 'nodemailer';
import Stripe from 'stripe';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};

function readEnv(file = '.env'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : []) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return { ...out, ...Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(STRIPE_SECRET_KEY|RESEND_API_KEY|ANTHROPIC_SERVICE_KEY|ANTHROPIC_BASE_URL|DEEPL_API_KEY|MAIL_FROM|GMAIL_APP_PASS)$/.test(k)) as [string, string][]) };
}

const isWindows = process.platform === 'win32';
function gcloud(args: string[], input?: string): { ok: boolean; out: string; err: string } {
  // Arguments here never contain spaces or shell characters; secret values only travel on stdin.
  const r = spawnSync(isWindows ? 'gcloud.cmd' : 'gcloud', args, { input, encoding: 'utf8', shell: isWindows });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
function must(args: string[], input?: string): string {
  const r = gcloud(args, input);
  if (!r.ok) throw new Error(`gcloud ${args.slice(0, 3).join(' ')} failed:\n${r.err}`);
  return r.out;
}

const env = readEnv();
const project = arg('project') ?? must(['config', 'get-value', 'project']);
const region = arg('region', 'us-central1')!;
let domain = arg('domain');
if (!domain) throw new Error('Pass --domain sslip (free test name) or --domain <your domain>.');
const missing = ['STRIPE_SECRET_KEY', 'RESEND_API_KEY', 'ANTHROPIC_SERVICE_KEY', 'DEEPL_API_KEY'].filter(k => !env[k]);
if (missing.length) throw new Error(`Add to .env: ${missing.join(', ')}`);
const directAnthropic = env.ANTHROPIC_SERVICE_KEY.startsWith('sk-ant-');
const anthropicBaseUrl = (directAnthropic ? env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com' : env.ANTHROPIC_BASE_URL ?? '').replace(/\/+$/, '');
if (!/^https:\/\//.test(anthropicBaseUrl)) throw new Error('A gateway key (not sk-ant-...) needs ANTHROPIC_BASE_URL (https://...).');
if (!/^sk_(test|live)_/.test(env.STRIPE_SECRET_KEY)) throw new Error('STRIPE_SECRET_KEY must be a Stripe secret key (sk_test_... or sk_live_...).');

const gmail = arg('gmail');
const gmailPass = (env.GMAIL_APP_PASS ?? '').replace(/\s+/g, ''); // Google shows app passwords in groups of four
if (gmail && !/^[^@\s]+@[^@\s]+$/.test(gmail)) throw new Error('--gmail needs an email address');
if (gmail && gmailPass.length !== 16) throw new Error('--gmail needs GMAIL_APP_PASS in .env (the 16-letter app password; save the file).');
const smtpUrl = gmail ? `smtps://${encodeURIComponent(gmail)}:${encodeURIComponent(gmailPass)}@smtp.gmail.com:465` : '';

async function main() {
  if (smtpUrl) {
    await nodemailer.createTransport(smtpUrl).verify(); // signs in, sends nothing
    console.log(`Gmail SMTP login OK for ${gmail}`);
  }
  console.log(`Project ${project}, region ${region}; Claude via ${anthropicBaseUrl} (${directAnthropic ? 'API key' : 'gateway, Bearer token'})`);
  must(['services', 'enable', 'compute.googleapis.com', 'secretmanager.googleapis.com', `--project=${project}`]);

  if (domain === 'sslip') {
    if (!gcloud(['compute', 'addresses', 'describe', 'ast-proxy', `--region=${region}`, `--project=${project}`]).ok) {
      must(['compute', 'addresses', 'create', 'ast-proxy', `--region=${region}`, `--project=${project}`]);
    }
    const ip = must(['compute', 'addresses', 'describe', 'ast-proxy', `--region=${region}`, `--project=${project}`, '--format=value(address)']);
    domain = `${ip.replace(/\./g, '-')}.sslip.io`;
  }
  const site = `https://${domain}`;
  console.log(`Site: ${site}`);

  // ---- Stripe ----
  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  const mode = env.STRIPE_SECRET_KEY.startsWith('sk_live_') ? 'live' : 'test';
  // One product per plan: the Customer Portal only switches between products
  // (one price per billing interval each).
  const productFor = (id: string, name: string, description: string) =>
    stripe.products.retrieve(id).catch(() => stripe.products.create({ id, name, description }));
  const standardProduct = await productFor('translucent-standard', 'Translucent Standard', 'About 5 hours a month of video translated with Claude Opus.');
  const premiumProduct = await productFor('translucent-premium', 'Translucent Premium', 'About 10 hours a month of video translated with Claude Opus.');
  async function price(product: string, lookupKey: string, nickname: string, cents: number) {
    const found = (await stripe.prices.list({ lookup_keys: [lookupKey], active: true })).data[0];
    if (found && found.product === product && found.unit_amount === cents) return found;
    const created = await stripe.prices.create({ product, lookup_key: lookupKey, transfer_lookup_key: true, nickname, currency: 'usd', unit_amount: cents, recurring: { interval: 'month' } });
    if (found) await stripe.prices.update(found.id, { active: false }); // replaced: no new checkouts on it
    return created;
  }
  const standard = await price(standardProduct.id, 'translucent_standard_monthly', 'Standard', 999);
  const premium = await price(premiumProduct.id, 'translucent_premium_monthly', 'Premium', 1999);

  const portalParams: Stripe.BillingPortal.ConfigurationCreateParams = {
    business_profile: { headline: 'Translucent: manage your plan', privacy_policy_url: `${site}/privacy`, terms_of_service_url: `${site}/terms` },
    default_return_url: `${site}/account`,
    metadata: { app: 'translucent' },
    features: {
      customer_update: { enabled: true, allowed_updates: ['email'] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ['price'],
        proration_behavior: 'create_prorations',
        products: [
          { product: standardProduct.id, prices: [standard.id] },
          { product: premiumProduct.id, prices: [premium.id] },
        ],
      },
    },
  };
  const existingPortal = (await stripe.billingPortal.configurations.list({ active: true, limit: 100 })).data.find(c => c.metadata?.app === 'translucent');
  const portal = existingPortal
    ? await stripe.billingPortal.configurations.update(existingPortal.id, portalParams as Stripe.BillingPortal.ConfigurationUpdateParams)
    : await stripe.billingPortal.configurations.create(portalParams);

  // The signing secret is only returned when an endpoint is created: replace ours.
  const webhookUrl = `${site}/v1/stripe/webhook`;
  for (const e of (await stripe.webhookEndpoints.list({ limit: 100 })).data) if (e.url === webhookUrl) await stripe.webhookEndpoints.del(e.id);
  const webhook = await stripe.webhookEndpoints.create({
    url: webhookUrl,
    description: 'Translucent hosted service',
    enabled_events: [
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded',
      'checkout.session.async_payment_failed',
      'customer.subscription.created',
      'customer.subscription.updated',
      'customer.subscription.deleted',
      'invoice.payment_failed',
    ],
  });
  console.log(`Stripe (${mode} mode): Standard ${standard.id}, Premium ${premium.id}, portal ${portal.id}, webhook ${webhook.id}`);

  // ---- Secret Manager ----
  const existing = (name: string) => gcloud(['secrets', 'describe', name, `--project=${project}`]).ok;
  function put(name: string, value: string) {
    if (!value) throw new Error(`No value for ${name}`);
    if (existing(name)) {
      const current = gcloud(['secrets', 'versions', 'access', 'latest', `--secret=${name}`, `--project=${project}`]);
      if (current.ok && current.out === value) return;
      must(['secrets', 'versions', 'add', name, '--data-file=-', `--project=${project}`], value);
    } else {
      must(['secrets', 'create', name, '--replication-policy=automatic', '--data-file=-', `--project=${project}`], value);
    }
  }
  put('ast-anthropic-key', env.ANTHROPIC_SERVICE_KEY);
  put('ast-anthropic-base-url', anthropicBaseUrl);
  put('ast-deepl-key', env.DEEPL_API_KEY);
  put('ast-stripe-secret', env.STRIPE_SECRET_KEY);
  put('ast-stripe-webhook', webhook.secret!);
  put('ast-stripe-price-standard', standard.id);
  put('ast-stripe-price-premium', premium.id);
  put('ast-stripe-portal', portal.id);
  put('ast-resend-key', env.RESEND_API_KEY);
  put('ast-mail-from', smtpUrl ? `Translucent <${gmail}>` : env.MAIL_FROM || 'Translucent <onboarding@resend.dev>');
  if (smtpUrl) put('ast-smtp-url', smtpUrl);
  if (!existing('ast-admin-token')) put('ast-admin-token', randomBytes(32).toString('hex'));
  console.log('Secrets written to Secret Manager (values not shown).');
  console.log(`Next: PROJECT=${project} ZONE=${region}-a DOMAIN=${arg('domain') === 'sslip' ? 'sslip' : domain} MACHINE_TYPE=e2-micro DISK_TYPE=pd-standard server/deploy/gce.sh`);
}

main().catch(error => {
  console.error((error as Error).message);
  process.exit(1);
});
