# Privacy

The privacy policy is the page [backend/site/privacy.html](backend/site/privacy.html).
The API serves it at `/privacy`, and the extension links to it.

Before the extension collects more, sends data to another company or uses it
differently:

1. Update the page.
2. Update what people read when they agree: `agreeAi`, `agreeTerms` and `signInNote`
   in `lib/ui-text.ts` and `lib/ui-account.ts`, in every language.
3. Raise `CONSENT_VERSION` in `lib/consent.ts`. The line above the summary button and
   the checkbox at the sign-in then come back, and automatic summaries wait until
   people have agreed again. Whoever is signed in sees only the line, so tell them
   in another way too if the change is about their account.
4. Update `data_collection_permissions` in `wxt.config.ts`, which Firefox shows when
   people install the extension, and the list in `store/listing.md`.
