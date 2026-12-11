import { Repo } from '../db';

describe('Repo (SQLite)', () => {
  let repo: Repo;
  beforeEach(() => (repo = new Repo(':memory:')));
  afterEach(() => repo.close());

  it('prune removes what is only needed for a while: rate-limit records after a day, expired codes, sessions past 90 days, Stripe event ids after 30 days', () => {
    const day = 24 * 3600_000;
    const now = Date.UTC(2026, 11, 11);
    const a = repo.upsertAccount('a@example.com', now - 200 * day);
    repo.addRateEvent('ip:1.2.3.4', now - 2 * day);
    repo.addRateEvent('code:a@example.com', now - 3600_000);
    repo.addCode('a@example.com', 'old', now - 2 * day);
    repo.addCode('a@example.com', 'fresh', now + 600_000);
    repo.addSession('old-session', a.id, now - 91 * day);
    repo.addSession('new-session', a.id, now - day);
    repo.recordStripeEvent('evt_old', now - 31 * day);
    repo.recordStripeEvent('evt_new', now - day);
    repo.prune(now);
    expect(repo.countRateEvents('ip:1.2.3.4', 0)).toBe(0);
    expect(repo.countRateEvents('code:a@example.com', 0)).toBe(1);
    expect(repo.latestCode('a@example.com')?.codeHash).toBe('fresh');
    expect(repo.allCodeHashes()).toEqual(['fresh']);
    expect(repo.allSessionHashes()).toEqual(['new-session']);
    expect(repo.recordStripeEvent('evt_old', now)).toBe(true); // forgotten
    expect(repo.recordStripeEvent('evt_new', now)).toBe(false); // still remembered (Stripe retries for days)
    expect(repo.accountById(a.id)).not.toBeNull(); // accounts stay until deleted
  });

  it('deleteAccount removes the account and everything tied to it, and nothing else', () => {
    const a = repo.upsertAccount('gone@example.com');
    const b = repo.upsertAccount('stays@example.com');
    for (const acc of [a, b]) {
      repo.addSession(`s-${acc.id}`, acc.id);
      repo.addUsage(acc.id, '2026-12', { costUsd: 1, claudeRequests: 1, fastChars: 0 });
      repo.addCode(acc.email, `c-${acc.id}`, Date.now() + 600_000);
      repo.addRateEvent(`code:${acc.email}`, Date.now());
      repo.addRateEvent(`failpair:${acc.email}|1.2.3.4`, Date.now());
    }
    repo.deleteAccount(a.id);
    expect(repo.accountById(a.id)).toBeNull();
    expect(repo.accountByEmail('gone@example.com')).toBeNull();
    expect(repo.sessionAccount(`s-${a.id}`)).toBeNull();
    expect(repo.usageFor(a.id, '2026-12').costUsd).toBe(0);
    expect(repo.latestCode('gone@example.com')).toBeNull();
    expect(repo.countRateEvents('code:gone@example.com', 0)).toBe(0);
    expect(repo.countRateEvents('failpair:gone@example.com|1.2.3.4', 0)).toBe(0);
    expect(repo.sessionAccount(`s-${b.id}`)?.email).toBe('stays@example.com');
    expect(repo.usageFor(b.id, '2026-12').costUsd).toBe(1);
    expect(repo.countRateEvents('code:stays@example.com', 0)).toBe(1);
  });

  it('accounts are created once per email (case-insensitive)', () => {
    const a = repo.upsertAccount('Fan@Example.com ');
    const b = repo.upsertAccount('fan@example.com');
    expect(b.id).toBe(a.id);
    expect(a).toMatchObject({ email: 'fan@example.com', plan: 'free', subscriptionStatus: null });
    expect(repo.accountByEmail('FAN@example.com')?.id).toBe(a.id);
  });

  it('plans can be set and accounts found by Stripe customer', () => {
    const a = repo.upsertAccount('a@example.com');
    repo.setPlan(a.id, 'premium', 'active', 'cus_123');
    expect(repo.accountById(a.id)).toMatchObject({ plan: 'premium', subscriptionStatus: 'active', stripeCustomerId: 'cus_123' });
    expect(repo.accountByCustomer('cus_123')?.id).toBe(a.id);
  });

  it('usage accumulates per account and month', () => {
    const a = repo.upsertAccount('a@example.com');
    repo.addUsage(a.id, '2026-11', { costUsd: 0.5, claudeRequests: 1, fastChars: 0 });
    repo.addUsage(a.id, '2026-11', { costUsd: 0.25, claudeRequests: 0, fastChars: 120 });
    repo.addUsage(a.id, '2026-12', { costUsd: 1, claudeRequests: 1, fastChars: 0 });
    expect(repo.usageFor(a.id, '2026-11')).toEqual({ costUsd: 0.75, claudeRequests: 1, fastChars: 120 });
    expect(repo.usageFor(a.id, '2027-01')).toEqual({ costUsd: 0, claudeRequests: 0, fastChars: 0 });
  });

  it('a stripe event id is recorded once', () => {
    expect(repo.recordStripeEvent('evt_1')).toBe(true);
    expect(repo.recordStripeEvent('evt_1')).toBe(false);
  });

  it('sessions resolve to their account until revoked', () => {
    const a = repo.upsertAccount('a@example.com');
    repo.addSession('hash1', a.id);
    expect(repo.sessionAccount('hash1')?.id).toBe(a.id);
    repo.revokeSession('hash1');
    expect(repo.sessionAccount('hash1')).toBeNull();
  });
});
