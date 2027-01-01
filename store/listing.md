# Store listing for Comments AI

Copy these texts into the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole)
and [Firefox Add-ons](https://addons.mozilla.org/developers/).
The pictures are in this folder. They show a made-up video and made-up comments.
Screenshots 1–4 still show the previous name in the artwork; replace them when new shots are ready.

The website is [https://comments.youtubemore.com](https://comments.youtubemore.com).
Pricing: [https://comments.youtubemore.com/pricing](https://comments.youtubemore.com/pricing).
Privacy: [https://comments.youtubemore.com/privacy](https://comments.youtubemore.com/privacy).

## Chrome Web Store

**Title and summary** come from the extension itself, in 21 languages (`public/_locales`). A title may have 75
characters and a summary 132. The English title is:

> Comments AI: Summarize, Search & Export YouTube Comments

The English summary is:

> Search and sort all comments on a YouTube video, get AI summaries, ask questions, and export to CSV or PDF.

Keep **Comments AI** untranslated. Translate only the descriptive part of the title.

**Description**

> Comments AI helps you work through the comment section of a YouTube video without scrolling for hours.
>
> Open a video and load every comment and reply, then search, sort, summarize, ask questions, or export the thread.
>
> WHAT YOU CAN DO
> • Search and sort all comments and replies on the video you have open
> • Get an AI summary of what people are saying
> • Ask questions about the comments, in your own language
> • Export the loaded comments to CSV or PDF
> • Switch between Top and Newest, and show comments that YouTube’s Top view leaves out
>
> WHO IT HELPS
> Viewers who want the main points of a long comment section. Creators who want to know what their audience liked or asked. Students, researchers and marketers who need the comments as data.
>
> It summarizes the comments, not the video itself.
>
> FREE
> Loading, sorting and searching comments is free on every plan. After you sign in with Google, the Free plan includes AI summaries of 5 videos a month. You can also try a few summaries without an account.
>
> PAID PLANS
> Paid plans start at $5 a month for more videos. Pro and Unlimited also include export. Plans renew monthly until you cancel in the extension. See https://comments.youtubemore.com/pricing
>
> YOUR DATA
> The extension works only on YouTube. Loading, searching and exporting happen in your browser. Comments, the video title and the video ID go to our server only when you ask for a summary or an answer, or when a paid plan writes an automatic summary. We do not store the comments. If you sign in with Google, we store your name, email, profile picture, plan and usage. We never sell your data. Privacy policy: https://comments.youtubemore.com/privacy
>
> AI can make mistakes, so check the comments before you rely on an answer.
>
> Paid plans are sold by the developer of this extension through the reseller Polar, not by Google. Polar handles the payments. Comments AI is not affiliated with YouTube or Google.

The paid plans have to be for sale when this text goes live. Until then, leave out "PAID PLANS" and the sentences about Polar,
and answer **No** to in-app purchases below.

- Category: **Productivity** (Tools is also fine if Productivity is unavailable)
- Language: English
- Store icon: `icon-128.png`
- Screenshots: `screenshot-1.png`, `screenshot-2.png`, `screenshot-3.png`, `screenshot-4.png`
- Small promo tile: `promo-440x280.png`
- Homepage: https://comments.youtubemore.com
- Support: the website, or the support address on the privacy page

## Firefox Add-ons

Use the same title, description, pictures, homepage and privacy URL as Chrome.

**Summary** (at most 250 characters):

> Search and sort all comments on a YouTube video, get AI summaries, ask questions, and export to CSV or PDF. Free plan: 5 videos a month after Google sign-in. Paid plans from $5.

Firefox needs the sources zip from `npm run zip:firefox` so reviewers can rebuild the package.

The add-on ID is already set in the manifest (`comment-catcher@youtubecomments.local`). Keep that ID on every later upload.

## Privacy

**Single purpose**

> Load the comments of the YouTube video a person has open, so they can read, search, sort, export, summarize and question them.

**Why each permission is needed**

- `storage`: Keeps settings, the sign-in, and recent summaries and conversations in the browser.
- `identity`: Opens the Google sign-in window for people who want an account, a free monthly allowance, or a paid plan.
- Access to `https://*.youtube.com/*`: Reads the comments of the open video, and loads the rest from YouTube.
- Access to our server (`https://comments.youtubemore.com`): Sends the video ID, title and comments for a summary or answer when the person asks, checks the plan, and opens sign-in, checkout and the website pages.

**Remote code:** No, all code is in the package.

**Data the extension collects.** Tick these:

- Personally identifiable information (Google account name, email and profile picture, after signing in)
- Authentication information (the sign-in token)
- Website content (comment text, likes, video title)
- Web history / browsing activity: the ID of a video whose comments are loaded or summarized. Not a list of visited pages, but it names a page the person opened.

Then tick all three promises: not sold, not used for anything else, not used for credit checks.

Firefox also shows `data_collection_permissions` from the manifest: browsing activity, website content, and after sign-in personally identifying information and authentication information.

**Privacy policy:** https://comments.youtubemore.com/privacy

## Distribution

- Contains in-app purchases: **Yes**
- Visibility: start with **Unlisted**, test one real purchase, then switch to **Public**. Nobody can find an unlisted extension by searching the store.
- Declare yourself a **trader**. The address, email and phone number you verify are shown on the listing in the EU.

## For the reviewers (test instructions)

> 1. Open a YouTube video with comments. If the tab was open before you installed the extension, refresh it. Click the extension. There is no opening screen, and nothing is read on YouTube before this first click.
> 2. All comments load by themselves, because "Auto" is on by default. "Auto" and "Dark mode" are at the top of the account menu, the last button in the header. "Load all" does the same by hand. Loading, sorting and searching run in the browser and need no account.
> 3. "Show spam" is off by default, so the list under Top matches YouTube's Top view. Turn it on to list the comments that view leaves out.
> 4. A few AI summaries work without an account. "Summarize all comments" sends the video ID, title and comments to our server and an AI service. Without a paid plan, no summary is ever made automatically.
> 5. For the free tier, open the account menu, tick the agreement below the Google button, and sign in with any Google account. After Google sign-in, the Free plan includes AI summaries of 5 videos a month. Export is part of Pro and Unlimited.
> 6. Pricing: https://comments.youtubemore.com/pricing — Privacy: https://comments.youtubemore.com/privacy

## After the first upload

1. The dashboard shows the extension's ID. In Google Cloud, add `https://<that ID>.chromiumapp.org/` to the redirect addresses of the sign-in client. Without it, nobody can sign in.
2. In Google Cloud, publish the app ("In production"), so everyone can sign in.
3. When it is live, set `STORE_URL` on the server. The website then shows the install button.
