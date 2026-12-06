// The page Stripe sends people back to (web/billing-done.html, served at /billing/done).
import { billingDoneText } from './accountText';

function show() {
  const { title, body } = billingDoneText(new URLSearchParams(location.search).get('result'));
  document.title = `${title}: Translucent`;
  (document.getElementById('doneTitle') as HTMLElement).textContent = title;
  (document.getElementById('doneBody') as HTMLElement).textContent = body;
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
else show();
