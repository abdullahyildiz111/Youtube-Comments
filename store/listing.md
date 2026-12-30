# Chrome Web Store listing

Copy these texts into the [developer dashboard](https://chrome.google.com/webstore/devconsole).
The pictures are in this folder. They show a made-up video and made-up comments.

## Store listing

**Title and summary** come from the extension itself, in 21 languages (`public/_locales`). A title may have 75
characters and a summary 132. The English title is:

> AI Summary, Search & Export for YouTube Comments

It names comments on purpose: the AI summarizes the comments and replies, not the video. If a reviewer objects
to "YouTube" in the title, end it with "for YouTube™".

**Description**

> Summarize, search and export the comments of any YouTube video.
>
> Open a video and the extension loads the whole comment section, replies included, without scrolling. Then you can:
>
> • Get an AI summary of the comments and replies in one paragraph, in the language you choose
> • Find any comment by word, username or timestamp
> • Ask questions, such as "What are people complaining about?"
> • Download everything to Excel or Google Sheets (CSV), or as a PDF
> • Sort by Top or Newest
>
> WHO IT HELPS
> Viewers who want the main points of a long comment section. Creators who want to know what their audience liked or asked. Students, researchers and marketers who need feedback as data.
>
> It summarizes the comments, not the video itself.
>
> FREE
> Loading, sorting, searching and exporting are free and need no account. Your first 3 AI summaries need no account either. Sign in with Google to get 3 AI summaries and 5 questions every month.
>
> PAID PLAN
> $7.99 a month for 200 AI summaries and questions, and automatic summaries when you open a video. Cancel any time. 14-day refund.
>
> YOUR DATA
> The extension works only on YouTube. Comments are sent to our server only for an AI summary or answer, and we do not store them. If you sign in, we store your name, email, profile picture, plan and usage. We never sell your data.
>
> AI can make mistakes, so check the comments before you rely on an answer.
>
> The paid plan is sold by the developer of this extension, not by Google. Payments are handled by Paddle. This extension is not affiliated with YouTube or Google.

- Category: **Tools**
- Language: English
- Store icon: `icon-128.png`
- Screenshots: `screenshot-1.png`, `screenshot-2.png`, `screenshot-3.png`
- Small promo tile: `promo-440x280.png`
- Homepage: the website. Support: `mailto:` the support address, or the website.

## Privacy

**Single purpose**

> Load the comments of the YouTube video a person has open, so they can read, search, export, summarize and question them.

**Why each permission is needed**

- `storage`: Keeps settings, the sign-in, and recent summaries and conversations in the browser.
- `identity`: Opens the Google sign-in window for people who want to keep using the AI.
- Access to `youtube.com`: Reads the comments of the open video, and loads the rest from YouTube.
- Access to our server: Sends comments for a summary or answer when the person asks, and checks their plan.

**Remote code:** No, all code is in the package.

**Data the extension collects.** Tick these:

- Personally identifiable information (name, email and profile picture, after signing in)
- Authentication information (the sign-in token)
- Website content (comments, video title)
- Web history: the ID of a video whose comments are summarized. Not a list of visited pages, but it names a page the person opened.

Then tick all three promises: not sold, not used for anything else, not used for credit checks.

**Privacy policy:** the website's `/privacy` page.

## Distribution

- Contains in-app purchases: **Yes**
- Visibility: start with **Unlisted**, test one real purchase, then switch to **Public**. Nobody can find an unlisted extension by searching the store.
- Declare yourself a **trader**. The address, email and phone number you verify are shown on the listing in the EU.

## For the reviewers (test instructions)

> Open any YouTube video with comments and click the extension. Choose "Load all comments". Loading, search and export run in the browser and need no account. "Summarize all comments" works 3 times without an account. The text directly above that button says that the video's title and comments go to our server and an AI service, and that asking for a summary means agreeing to it. No comments are sent before that. For questions and more summaries, tick the box for the terms and privacy policy and sign in with any Google account; it gets 3 summaries and 5 questions.

## After the first upload

1. The dashboard shows the extension's ID. In Google Cloud, add `https://<that ID>.chromiumapp.org/` to the redirect addresses of the sign-in client. Without it, nobody can sign in.
2. In Google Cloud, publish the app ("In production"), so everyone can sign in.
3. When it is live, set `STORE_URL` on the server. The website then shows the install button.
