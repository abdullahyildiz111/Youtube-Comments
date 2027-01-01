/**
 * What the checkout page says, written like the templates in site/. All of it is in this
 * list, so that the tests can name what has no translation in site/i18n.
 */
export const CHECKOUT = {
  choosePlan: 'Choose your plan',
  changePlan: 'Change your plan',
  forAccount: 'For {{account}}',
  yourPlan: 'Your plan',
  notAvailable: 'Not available yet',
  chooseThis: 'Choose {{plan}}',
  changeToThis: 'Change to {{plan}}',
  manageHint: 'Cancel, change your card or see your invoices:',
  manage: 'Manage subscription',
  consent:
    'By subscribing you agree that the service starts right away, that payments are non-refundable, and that you waive the right of withdrawal. See the <a href="/terms">terms</a> and the <a href="/refunds">refund policy</a>.',
  note: 'Plans renew every month until you cancel, which you can do at any time. Polar, our reseller, handles the payment, and sales tax may be added or included. See the <a href="/terms">terms</a> and the <a href="/refunds">refund policy</a>.',

  signInTitle: 'Choose your plan in the extension',
  signInForPlan:
    'A plan belongs to your account in the extension, so that is where you get the {{plan}} plan:',
  signInForAnyPlan:
    'A plan belongs to your account in the extension, so that is where you get a plan:',
  signInSteps:
    '1. Open the extension on a YouTube video, and click the account button.<br />2. Sign in with Google.<br />3. Click “Upgrade”. This page then opens again, for your account.',
  comparePlans: '<a href="/pricing">Compare the plans</a>',

  expiredTitle: 'This link has expired',
  expired:
    'Open the extension, click the account button, then “Upgrade” or “Change plan” to get a new one.',
  tooManyTitle: 'Too many requests',
  tooMany: 'Please wait a minute, then try again.',
  notForSaleTitle: 'Plans are not for sale yet',
  notForSale: 'Please come back later.',
  failedTitle: 'That did not work',
  failed: 'Payments are unavailable right now, and nothing has changed. Please try again shortly.',

  confirmTitle: 'Change from {{from}} to {{plan}}?',
  confirmBigger:
    '{{plan}} starts right away. Your card is charged now for the difference between the two plans until your next renewal. After that you pay {{price}} a month, plus sales tax if it applies.',
  confirmSmaller:
    'You keep {{from}} until the end of the month you paid for. Then {{plan}} starts, for {{price}} a month, plus sales tax if it applies. Nothing is charged now.',
  backToPlans: 'Back to all plans',
  biggerTitle: 'You now have {{plan}}',
  bigger:
    'It switches on by itself, usually within a minute. You can close this page and open the extension again. Polar emails you the receipt.',
  smallerTitle: '{{plan}} starts with your next month',
  smaller:
    'You keep {{from}} until the end of the month you paid for. You can close this page.',

  needsPaymentTitle: 'Your subscription needs attention',
  needsPayment:
    'Its last payment did not go through, or it is paused. Sort that out first, then you can change your plan.',
  notChargedTitle: 'Your card was not charged',
  notCharged:
    'The payment did not go through, so you still have the plan you had. Check your card, then try again.',
  endingTitle: 'Your subscription is set to end',
  ending:
    'It was cancelled, so its plan cannot change. Resume it first, then choose the plan you want.',
  busyTitle: 'Another change is under way',
  busy: 'Please wait a minute, then look at your subscription.',
} as const;
