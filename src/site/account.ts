// The website's account page (web/account.html): sign in with an emailed code,
// see the plan and hours left, subscribe (Stripe Checkout), manage (Stripe
// Customer Portal), sign out. Talks to the hosted server's API on the same origin.
import { accountHoursText, planLabel, type SiteAccount } from './accountText';

const TOKEN_KEY = 'translucent.session';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}
function writeToken(token: string) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // storage blocked: the session lasts for this page only
  }
}

let token = readToken();

class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(typeof data?.message === 'string' ? data.message : `The server answered ${res.status}. Try again.`, res.status);
  return data as T;
}

function setStatus(text: string, kind: '' | 'error' | 'ok' = '') {
  const el = $('status');
  el.textContent = text;
  el.className = `status${kind ? ` ${kind}` : ''}`;
}

const chosenPlan = (): 'standard' | 'premium' | null => {
  const plan = new URLSearchParams(location.search).get('plan');
  return plan === 'standard' || plan === 'premium' ? plan : null;
};

function showSignedOut() {
  $('heading').textContent = 'Sign in';
  $('signedOut').classList.remove('hidden');
  $('signedIn').classList.add('hidden');
}

function render(account: SiteAccount) {
  $('heading').textContent = 'Your account';
  $('signedOut').classList.add('hidden');
  $('signedIn').classList.remove('hidden');
  $('who').textContent = account.email;
  $('planName').textContent = account.active ? planLabel(account.plan) : account.plan === 'free' ? 'Free' : `${planLabel(account.plan)} (payment needed)`;
  $('usage').classList.toggle('hidden', !account.active);
  $('hours').textContent = accountHoursText(account);
  $<HTMLProgressElement>('hoursBar').value = account.hoursIncluded ? Math.max(0, Math.min(1, account.hoursLeft / account.hoursIncluded)) : 0;
  $('subscribe').classList.toggle('hidden', account.active);
  $('manageBox').classList.toggle('hidden', !account.active);
  // The plan picked on the pricing page is the highlighted one.
  const chosen = chosenPlan();
  if (chosen) {
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-plan]')) b.classList.toggle('primary', b.dataset.plan === chosen);
  }
  if (account.exhausted) setStatus("This month's hours are used up: the free translator takes over until next month. Upgrade under Manage subscription.");
  else if (account.warn) setStatus("You've used over 80% of this month's hours.");
}

async function refresh() {
  if (!token) return showSignedOut();
  try {
    render(await api<SiteAccount>('/v1/me'));
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      token = '';
      writeToken('');
      showSignedOut();
      setStatus('Your session ended. Sign in again.');
    } else setStatus((error as Error).message, 'error');
  }
}

async function busy(button: HTMLButtonElement, work: () => Promise<void>) {
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    setStatus((error as Error).message, 'error');
  } finally {
    button.disabled = false;
  }
}

function setup() {
  const email = $<HTMLInputElement>('email');
  const code = $<HTMLInputElement>('code');

  $<HTMLFormElement>('emailForm').addEventListener('submit', event => {
    event.preventDefault();
    const address = email.value.trim();
    if (!address.includes('@')) return setStatus('Enter your email address.', 'error');
    void busy($<HTMLButtonElement>('sendCode'), async () => {
      await api('/v1/auth/start', { email: address });
      $('codeForm').classList.remove('hidden');
      $('codeHint').textContent = `Sent to ${address}. It expires in 10 minutes.`;
      setStatus('');
      code.focus();
    });
  });

  $<HTMLFormElement>('codeForm').addEventListener('submit', event => {
    event.preventDefault();
    const digits = code.value.trim();
    if (!/^\d{6}$/.test(digits)) return setStatus('Enter the 6-digit code from the email.', 'error');
    void busy($<HTMLButtonElement>('signIn'), async () => {
      const r = await api<{ token: string }>('/v1/auth/verify', { email: email.value.trim(), code: digits });
      token = r.token;
      writeToken(token);
      code.value = '';
      setStatus('');
      await refresh();
    });
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-plan]')) {
    button.addEventListener('click', () =>
      void busy(button, async () => {
        setStatus('Opening checkout...');
        const r = await api<{ url: string }>('/v1/billing/checkout', { plan: button.dataset.plan });
        location.assign(r.url);
      })
    );
  }

  $<HTMLButtonElement>('manage').addEventListener('click', event =>
    void busy(event.currentTarget as HTMLButtonElement, async () => {
      const r = await api<{ url: string }>('/v1/billing/portal', {});
      location.assign(r.url);
    })
  );

  $<HTMLButtonElement>('deleteStart').addEventListener('click', () => {
    $('deleteConfirm').classList.remove('hidden');
    $('deleteStart').classList.add('hidden');
    $<HTMLButtonElement>('deleteNo').focus();
  });
  $<HTMLButtonElement>('deleteNo').addEventListener('click', () => {
    $('deleteConfirm').classList.add('hidden');
    $('deleteStart').classList.remove('hidden');
  });
  $<HTMLButtonElement>('deleteYes').addEventListener('click', event =>
    void busy(event.currentTarget as HTMLButtonElement, async () => {
      await api('/v1/account/delete', {});
      token = '';
      writeToken('');
      $('deleteConfirm').classList.add('hidden');
      $('deleteStart').classList.remove('hidden');
      $('codeForm').classList.add('hidden');
      showSignedOut();
      setStatus('Your account was deleted.', 'ok');
    })
  );

  $<HTMLButtonElement>('signOut').addEventListener('click', event =>
    void busy(event.currentTarget as HTMLButtonElement, async () => {
      await api('/v1/auth/signout', {}).catch(() => undefined); // signed out here either way
      token = '';
      writeToken('');
      $('codeForm').classList.add('hidden');
      showSignedOut();
      setStatus('Signed out.', 'ok');
    })
  );

  void refresh();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
else setup();
