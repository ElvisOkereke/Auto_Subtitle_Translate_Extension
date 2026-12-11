import Stripe from 'stripe';
import { createApp } from '../app';
import { loadConfig } from '../config';
import { sha256 } from '../auth';
import { setPlanCommand } from '../admin';
import { testDeps } from './helpers';

const realStripe = new Stripe('sk_test_dummy');

/** Stripe's current subscription state, as subscriptions.retrieve returns it. */
const subs: Record<string, any> = {};
const liveSub = (id: string, customer: string, price: string, status: string, periodStart = 1_780_000_000) => {
  subs[id] = { object: 'subscription', id, customer, status, items: { data: [{ price: { id: price }, current_period_start: periodStart, current_period_end: periodStart + 30 * 86400 }] } };
  return subs[id];
};

function setup() {
  const created: { checkout: any[]; portal: any[]; deletedCustomers: string[] } = { checkout: [], portal: [], deletedCustomers: [] };
  const stripe = {
    customers: { del: async (id: string) => (created.deletedCustomers.push(id), { id, deleted: true }) },
    subscriptions: { retrieve: async (id: string) => subs[id] },
    checkout: { sessions: { create: async (p: any) => (created.checkout.push(p), { url: 'https://checkout.stripe.test/c/session_1' }) } },
    billingPortal: { sessions: { create: async (p: any) => (created.portal.push(p), { url: 'https://billing.stripe.test/p/session_1' }) } },
    webhooks: realStripe.webhooks,
  };
  const deps = testDeps({ stripe });
  const app = createApp(deps);
  const account = deps.repo.upsertAccount('buyer@example.com');
  deps.repo.addSession(sha256('tok'), account.id);
  const auth = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const webhook = (event: object, secret = deps.config.stripe.webhookSecret) => {
    const payload = JSON.stringify(event);
    const header = realStripe.webhooks.generateTestHeaderString({ payload, secret });
    return app.request('/v1/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': header, 'content-type': 'application/json' }, body: payload });
  };
  return { deps, app, account, auth, created, webhook };
}

const subscription = (customer: string, price: string, status: string, id = 'sub_1') => ({ object: 'subscription', id, customer, status, items: { data: [{ price: { id: price } }] } });

describe('billing', () => {
  it('checkout returns the Stripe URL for the chosen plan’s price', async () => {
    const { app, auth, created, account } = setup();
    const res = await app.request('/v1/billing/checkout', { method: 'POST', headers: auth, body: JSON.stringify({ plan: 'premium' }) });
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.test/c/session_1' });
    expect(created.checkout[0]).toMatchObject({
      mode: 'subscription',
      line_items: [{ price: 'price_premium', quantity: 1 }],
      client_reference_id: String(account.id),
      customer_email: 'buyer@example.com',
      metadata: { plan: 'premium' },
    });
    expect((await app.request('/v1/billing/checkout', { method: 'POST', headers: auth, body: JSON.stringify({ plan: 'free' }) })).status).toBe(400);
  });

  it('checkout.session.completed activates the plan for client_reference_id', async () => {
    const { webhook, deps, account } = setup();
    liveSub('sub_1', 'cus_9', 'price_std', 'active');
    const res = await webhook({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { object: 'checkout.session', client_reference_id: String(account.id), customer: 'cus_9', payment_status: 'paid', subscription: 'sub_1', metadata: { plan: 'standard' } } } });
    expect(res.status).toBe(200);
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'standard', subscriptionStatus: 'active', stripeCustomerId: 'cus_9' });
  });

  it('subscription updates, deletion and failed payments apply the subscription’s current state', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'standard', 'active', 'cus_9');
    deps.repo.setSubscription(account.id, 'sub_1', null);
    liveSub('sub_1', 'cus_9', 'price_premium', 'active');
    await webhook({ id: 'evt_2', type: 'customer.subscription.updated', data: { object: subscription('cus_9', 'price_premium', 'active') } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'premium', subscriptionStatus: 'active' });
    liveSub('sub_1', 'cus_9', 'price_premium', 'past_due');
    await webhook({ id: 'evt_3', type: 'invoice.payment_failed', data: { object: { object: 'invoice', customer: 'cus_9', subscription: 'sub_1' } } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'premium', subscriptionStatus: 'past_due' });
    liveSub('sub_1', 'cus_9', 'price_premium', 'canceled');
    await webhook({ id: 'evt_4', type: 'customer.subscription.deleted', data: { object: subscription('cus_9', 'price_premium', 'canceled') } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'free', subscriptionStatus: 'canceled' });
  });

  it('a failed invoice that leaves the subscription active does not lock the user out', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_9');
    deps.repo.setSubscription(account.id, 'sub_1', null);
    liveSub('sub_1', 'cus_9', 'price_premium', 'active'); // e.g. a failed proration invoice
    await webhook({ id: 'evt_inv', type: 'invoice.payment_failed', data: { object: { object: 'invoice', customer: 'cus_9', subscription: 'sub_1' } } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'premium', subscriptionStatus: 'active' });
  });

  it('events about another subscription than the account’s are ignored (one subscription per account)', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_9');
    deps.repo.setSubscription(account.id, 'sub_main', null);
    liveSub('sub_other', 'cus_9', 'price_std', 'canceled');
    await webhook({ id: 'evt_o', type: 'customer.subscription.deleted', data: { object: subscription('cus_9', 'price_std', 'canceled', 'sub_other') } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'premium', subscriptionStatus: 'active' });
  });

  it('checkout is refused while the account has a live or past-due subscription (manage it in the portal)', async () => {
    const { app, auth, deps, account } = setup();
    deps.repo.setPlan(account.id, 'standard', 'active', 'cus_9');
    expect((await app.request('/v1/billing/checkout', { method: 'POST', headers: auth, body: JSON.stringify({ plan: 'premium' }) })).status).toBe(409);
    deps.repo.setPlan(account.id, 'standard', 'past_due', 'cus_9');
    expect((await app.request('/v1/billing/checkout', { method: 'POST', headers: auth, body: JSON.stringify({ plan: 'premium' }) })).status).toBe(409);
  });

  it('the budget runs per billing period, not per calendar month', async () => {
    const { webhook, deps, account } = setup();
    const periodStart = Date.UTC(2026, 9, 31) / 1000; // subscribed on Oct 31
    liveSub('sub_p', 'cus_p', 'price_std', 'active', periodStart);
    await webhook({ id: 'evt_pp', type: 'checkout.session.completed', data: { object: { object: 'checkout.session', client_reference_id: String(account.id), customer: 'cus_p', payment_status: 'paid', subscription: 'sub_p', metadata: { plan: 'standard' } } } });
    const { accountStatus } = require('../app');
    const acc = deps.repo.accountById(account.id)!;
    const oct31 = accountStatus(deps.repo, acc, Date.UTC(2026, 9, 31, 12));
    const nov2 = accountStatus(deps.repo, acc, Date.UTC(2026, 10, 2, 12));
    expect(oct31.month).toBe(nov2.month); // same budget period across the month boundary
  });

  it('a webhook without a valid signature is 400 and changes nothing', async () => {
    const { app, webhook, deps, account } = setup();
    const event = { id: 'evt_5', type: 'checkout.session.completed', data: { object: { client_reference_id: String(account.id), customer: 'cus_x', metadata: { plan: 'premium' } } } };
    expect((await webhook(event, 'whsec_wrong')).status).toBe(400);
    expect((await app.request('/v1/stripe/webhook', { method: 'POST', body: JSON.stringify(event) })).status).toBe(400);
    expect(deps.repo.accountById(account.id)?.plan).toBe('free');
  });

  it('the same event delivered twice is applied once', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_9');
    deps.repo.setSubscription(account.id, 'sub_1', null);
    liveSub('sub_1', 'cus_9', 'price_premium', 'canceled');
    const deleted = { id: 'evt_6', type: 'customer.subscription.deleted', data: { object: subscription('cus_9', 'price_premium', 'canceled') } };
    await webhook(deleted);
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_9'); // re-subscribed meanwhile
    liveSub('sub_1', 'cus_9', 'price_premium', 'active');
    const again = await webhook(deleted);
    expect(again.status).toBe(200);
    expect(deps.repo.accountById(account.id)?.plan).toBe('premium');
  });

  it('portal returns the Customer Portal URL for a customer, 400 without one', async () => {
    const { app, auth, deps, account, created } = setup();
    expect((await app.request('/v1/billing/portal', { method: 'POST', headers: auth })).status).toBe(400);
    deps.repo.setPlan(account.id, 'standard', 'active', 'cus_9');
    const res = await app.request('/v1/billing/portal', { method: 'POST', headers: auth });
    expect(await res.json()).toEqual({ url: 'https://billing.stripe.test/p/session_1' });
    expect(created.portal[0]).toMatchObject({ customer: 'cus_9' });
    expect(created.portal[0].configuration).toBeUndefined(); // the account's default portal settings
  });

  it('the portal uses the configuration made by the setup script when one is set (a new Stripe account has no default)', async () => {
    const { app, auth, deps, account, created } = setup();
    deps.config.stripe.portalConfiguration = 'bpc_123';
    deps.repo.setPlan(account.id, 'standard', 'active', 'cus_9');
    await app.request('/v1/billing/portal', { method: 'POST', headers: auth });
    expect(created.portal[0]).toMatchObject({ customer: 'cus_9', configuration: 'bpc_123' });
    expect(loadConfig({ STRIPE_PORTAL_CONFIGURATION: 'bpc_9' }).stripe.portalConfiguration).toBe('bpc_9');
  });

  it('deleting an account removes it here and its Stripe customer (which ends the subscription and forgets the card)', async () => {
    const { app, auth, deps, account, created } = setup();
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_del');
    deps.repo.addUsage(account.id, '2026-12', { costUsd: 2, claudeRequests: 3, fastChars: 0 });
    const res = await app.request('/v1/account/delete', { method: 'POST', headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(created.deletedCustomers).toEqual(['cus_del']);
    expect(deps.repo.accountById(account.id)).toBeNull();
    expect((await app.request('/v1/me', { headers: auth })).status).toBe(401); // the session went with it
  });

  it('if Stripe refuses, nothing is deleted (so the subscription is never left running for a deleted account)', async () => {
    const { app, auth, deps, account } = setup();
    (deps.stripe as any).customers.del = async () => {
      throw new Error('stripe down');
    };
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_keep');
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await app.request('/v1/account/delete', { method: 'POST', headers: auth });
    errors.mockRestore();
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('delete_failed');
    expect(deps.repo.accountById(account.id)).not.toBeNull();
  });

  it('an account that never paid is deleted without calling Stripe', async () => {
    const { app, auth, deps, account, created } = setup();
    expect((await app.request('/v1/account/delete', { method: 'POST', headers: auth })).status).toBe(200);
    expect(created.deletedCustomers).toEqual([]);
    expect(deps.repo.accountById(account.id)).toBeNull();
  });

  it('admin endpoint requires the admin token and sets the plan', async () => {
    const { app, deps } = setup();
    const body = JSON.stringify({ email: 'friend@example.com', plan: 'premium' });
    expect((await app.request('/v1/admin/plan', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status).toBe(401);
    expect((await app.request('/v1/admin/plan', { method: 'POST', headers: { 'x-admin-token': 'nope', 'content-type': 'application/json' }, body })).status).toBe(401);
    const ok = await app.request('/v1/admin/plan', { method: 'POST', headers: { 'x-admin-token': 'admin-secret', 'content-type': 'application/json' }, body });
    expect(ok.status).toBe(200);
    expect(deps.repo.accountByEmail('friend@example.com')).toMatchObject({ plan: 'premium', subscriptionStatus: 'active' });
  });

  it('admin endpoint is disabled when no admin token is configured', async () => {
    const deps = testDeps({ config: { ...testDeps().config, adminToken: '' } });
    const res = await createApp(deps).request('/v1/admin/plan', { method: 'POST', headers: { 'x-admin-token': '', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com', plan: 'premium' }) });
    expect(res.status).toBe(401);
  });

  it('admin CLI set-plan sets the plan', () => {
    const { deps } = setup();
    expect(setPlanCommand(deps.repo, ['set-plan', 'cli@example.com', 'standard'])).toMatch(/standard/);
    expect(deps.repo.accountByEmail('cli@example.com')).toMatchObject({ plan: 'standard', subscriptionStatus: 'active' });
    expect(setPlanCommand(deps.repo, ['set-plan', 'cli@example.com', 'free'])).toMatch(/free/);
    expect(deps.repo.accountByEmail('cli@example.com')).toMatchObject({ plan: 'free', subscriptionStatus: null });
    expect(() => setPlanCommand(deps.repo, ['set-plan', 'cli@example.com', 'gold'])).toThrow(/plan/);
  });

  it('admin CLI "session" signs an email in (operators on the VM only: checking a live deployment without reading its inbox)', () => {
    const { deps } = setup();
    const token = setPlanCommand(deps.repo, ['session', 'Check@Example.com']);
    expect(token).toMatch(/^[\w-]{40,}$/);
    expect(deps.repo.sessionAccount(sha256(token))?.email).toBe('check@example.com');
    expect(() => setPlanCommand(deps.repo, ['session', 'not-an-email'])).toThrow(/email/);
  });

  it('an unpaid checkout (payment still pending) does not activate; async_payment_succeeded does', async () => {
    const { webhook, deps, account } = setup();
    liveSub('sub_7', 'cus_7', 'price_premium', 'active');
    const session = { object: 'checkout.session', client_reference_id: String(account.id), customer: 'cus_7', subscription: 'sub_7', metadata: { plan: 'premium' } };
    await webhook({ id: 'evt_p1', type: 'checkout.session.completed', data: { object: { ...session, payment_status: 'unpaid' } } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'free', subscriptionStatus: 'incomplete', stripeCustomerId: 'cus_7' });
    await webhook({ id: 'evt_p2', type: 'checkout.session.async_payment_succeeded', data: { object: { ...session, payment_status: 'paid' } } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'premium', subscriptionStatus: 'active' });
  });

  it('an older subscription event arriving after a newer one cannot revive a cancelled subscription', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'premium', 'active', 'cus_9');
    deps.repo.setSubscription(account.id, 'sub_1', null);
    liveSub('sub_1', 'cus_9', 'price_premium', 'canceled'); // Stripe's current state
    await webhook({ id: 'evt_new', created: 2000, type: 'customer.subscription.deleted', data: { object: subscription('cus_9', 'price_premium', 'canceled') } });
    await webhook({ id: 'evt_old', created: 1000, type: 'customer.subscription.updated', data: { object: subscription('cus_9', 'price_premium', 'active') } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'free', subscriptionStatus: 'canceled' });
  });

  it('a failure while applying an event leaves it unrecorded, so Stripe’s retry is processed', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'standard', 'active', 'cus_9');
    const original = deps.repo.setPlan.bind(deps.repo);
    let fail = true;
    deps.repo.setPlan = (...args: Parameters<typeof original>) => {
      if (fail) {
        fail = false;
        throw new Error('disk full');
      }
      return original(...args);
    };
    deps.repo.setSubscription(account.id, 'sub_1', null);
    liveSub('sub_1', 'cus_9', 'price_std', 'canceled');
    const event = { id: 'evt_retry', created: 3000, type: 'customer.subscription.deleted', data: { object: subscription('cus_9', 'price_std', 'canceled') } };
    expect((await webhook(event)).status).toBe(500);
    expect(deps.repo.accountById(account.id)?.plan).toBe('standard');
    expect((await webhook(event)).status).toBe(200);
    expect(deps.repo.accountById(account.id)?.plan).toBe('free');
  });

  it('a paid checkout takes the plan from the live subscription, not the session metadata', async () => {
    const { webhook, deps, account } = setup();
    liveSub('sub_m', 'cus_m', 'price_std', 'active');
    await webhook({ id: 'evt_m', type: 'checkout.session.completed', data: { object: { object: 'checkout.session', client_reference_id: String(account.id), customer: 'cus_m', payment_status: 'paid', subscription: 'sub_m', metadata: { plan: 'premium' } } } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'standard', subscriptionStatus: 'active' });
  });

  it('a checkout for another subscription is ignored while the account follows a live one', async () => {
    const { webhook, deps, account } = setup();
    deps.repo.setPlan(account.id, 'standard', 'active', 'cus_9');
    deps.repo.setSubscription(account.id, 'sub_main', null);
    liveSub('sub_main', 'cus_9', 'price_std', 'active');
    liveSub('sub_second', 'cus_9', 'price_premium', 'active');
    await webhook({ id: 'evt_s2', type: 'checkout.session.completed', data: { object: { object: 'checkout.session', client_reference_id: String(account.id), customer: 'cus_9', payment_status: 'paid', subscription: 'sub_second', metadata: { plan: 'premium' } } } });
    expect(deps.repo.accountById(account.id)).toMatchObject({ plan: 'standard', stripeSubscriptionId: 'sub_main' });
  });
});

