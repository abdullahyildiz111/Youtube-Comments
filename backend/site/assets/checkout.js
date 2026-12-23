// The extension opens this page with ?_ptxn=<transaction>. Paddle.js reads that
// itself and shows the payment window for it.
const { token, environment } = document.querySelector('.checkout').dataset;
const status = document.getElementById('checkout-status');
let paid = false;

if (!new URLSearchParams(location.search).get('_ptxn')) {
  status.textContent = 'To buy the paid plan, open the extension, sign in and choose Upgrade.';
} else if (!window.Paddle || !token) {
  status.textContent = 'The payment window could not be loaded. Switch off ad blockers for this page, then reload it.';
} else {
  if (environment === 'sandbox') Paddle.Environment.set('sandbox');
  Paddle.Initialize({
    token,
    eventCallback({ name }) {
      if (name === 'checkout.completed') {
        paid = true;
        status.textContent = 'Thank you! Your paid plan is on. You can close this page and open the extension again.';
      } else if (name === 'checkout.closed' && !paid) {
        status.textContent = 'You closed the payment window. Nothing was charged. Reload this page to open it again.';
      } else if (name === 'checkout.error') {
        status.textContent = 'The payment window could not be opened. Please start again from the extension.';
      }
    },
  });
}
