# Privacy

The privacy policy is the page [backend/site/privacy.html](backend/site/privacy.html).
The API serves it at `/privacy`. The extension does not link to it.

Before the extension collects more, sends data to another company or uses it
differently:

1. Update the page.
2. Tell people in the extension. Nothing does that yet: neither guests nor people who
   sign in are asked anything. The page promises it, and the Chrome Web Store
   [requires it](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements).
3. Update `data_collection_permissions` in `wxt.config.ts`, which Firefox shows when
   people install the extension, and the list in `store/listing.md`.
