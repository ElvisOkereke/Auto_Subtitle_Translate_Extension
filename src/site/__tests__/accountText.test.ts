import { accountHoursText, billingDoneText, planLabel } from '../accountText';

const account = { email: 'a@b.co', plan: 'standard', active: true, warn: false, exhausted: false, hoursIncluded: 5.2, hoursLeft: 4.5 };

describe('website account wording', () => {
  it('hours left, the same words as the extension popup', () => {
    expect(accountHoursText(account)).toBe('About 4.5 of 5.2 hours left this month');
    expect(accountHoursText({ ...account, hoursLeft: -0.3 })).toBe('About 0 of 5.2 hours left this month');
    expect(accountHoursText({ ...account, active: false })).toBe('');
  });

  it('plan names', () => {
    expect(planLabel('premium')).toBe('Premium');
    expect(planLabel('free')).toBe('Free');
  });

  it('the page Stripe returns to says what happened', () => {
    expect(billingDoneText('success').title).toBe("You're subscribed");
    expect(billingDoneText('cancel').body).toMatch(/Nothing was charged/);
    expect(billingDoneText('portal').title).toBe('Subscription updated');
    expect(billingDoneText('<script>').title).toBe('All done');
  });
});
