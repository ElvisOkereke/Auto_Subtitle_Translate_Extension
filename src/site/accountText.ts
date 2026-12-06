// Wording for the website's account page (pure: unit-tested).

export interface SiteAccount {
  email: string;
  plan: string;
  active: boolean;
  warn: boolean;
  exhausted: boolean;
  hoursIncluded: number;
  hoursLeft: number;
}

const LABELS: Record<string, string> = { free: 'Free', standard: 'Standard', premium: 'Premium' };

export const planLabel = (plan: string) => LABELS[plan] ?? plan;

/** Same wording as the extension popup: hours, not dollars. */
export function accountHoursText(account: SiteAccount): string {
  if (!account.active) return '';
  return `About ${Math.max(0, account.hoursLeft)} of ${account.hoursIncluded} hours left this month`;
}

/** What the page Stripe returns to says, by ?result=. */
export function billingDoneText(result: string | null): { title: string; body: string } {
  if (result === 'success')
    return {
      title: "You're subscribed",
      body: 'In the extension, open Settings, sign in with the same email and choose "My subscription". Every line is now translated with Claude Opus.',
    };
  if (result === 'cancel') return { title: 'Checkout cancelled', body: 'Nothing was charged. You can pick a plan any time from your account.' };
  if (result === 'portal') return { title: 'Subscription updated', body: 'Changes made in the billing portal show in your account and in the extension within a minute.' };
  return { title: 'All done', body: 'You can close this tab, or go to your account.' };
}
