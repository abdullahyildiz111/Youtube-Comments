# Privacy

The privacy policy is the page [backend/site/privacy.html](backend/site/privacy.html).
The API serves it at `/privacy`, and the extension links to it.

Before the extension collects more, sends data to another company or uses it
differently:

1. Update the page.
2. Tell people in the extension. Nothing does that yet: guests are not asked anything,
   and people who are signed in do not see the checkbox again. The page promises it, and
   the Chrome Web Store
   [requires it](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements).
3. If the change is about accounts, update `agreeTerms` and `signInNote` in
   `lib/ui-text.ts` and `lib/ui-account.ts`, in every language, and raise
   `CONSENT_VERSION` in `lib/consent.ts`. The checkbox then comes back at the next
   sign-in.
4. Update `data_collection_permissions` in `wxt.config.ts`, which Firefox shows when
   people install the extension, and the list in `store/listing.md`.
