# Chrome Web Store listing

Copy these texts into the [developer dashboard](https://chrome.google.com/webstore/devconsole).
The pictures are in this folder. They show a made-up video and made-up comments.

## Store listing

**Title and summary** come from the extension itself (`wxt.config.ts`).

**Description**

> See what people really think of a YouTube video, without scrolling through thousands of comments.
>
> Comment Catcher loads the whole comment section of the video you have open. Then you can:
>
> • Search every comment and reply
> • Sort by Top or Newest
> • Export everything as a spreadsheet (CSV) or PDF
> • Get an AI summary in one paragraph, in the language you choose
> • Ask questions, such as "What are people complaining about?"
>
> FREE
> Loading, sorting, searching and exporting are free and need no account. Sign in with Google to get 3 AI summaries and 5 questions a month.
>
> PAID PLAN
> $7.99 a month for 200 AI summaries and questions, and automatic summaries when you open a video. Cancel any time. 14-day refund.
>
> YOUR DATA
> The extension works only on YouTube. Comments are sent to our server only for an AI summary or answer, and we do not store them. We never sell your data.
>
> AI can make mistakes, so check the comments before you rely on an answer.
>
> The paid plan is sold by the developer of this extension, not by Google. Payments are handled by Paddle. Comment Catcher is not affiliated with YouTube or Google.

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
- `identity`: Opens the Google sign-in window for people who want AI summaries.
- Access to `youtube.com`: Reads the comments of the open video, and loads the rest from YouTube.
- Access to our server: Sends comments for a summary or answer when the person asks, and checks their plan.

**Remote code:** No, all code is in the package.

**Data the extension collects.** Tick these:

- Personally identifiable information (name and email, after signing in)
- Authentication information (the sign-in token)
- Website content (comments, video title)
- Web history: the ID of a video whose comments are summarized. Not a list of visited pages, but it names a page the person opened.

Then tick all three promises: not sold, not used for anything else, not used for credit checks.

**Privacy policy:** the website's `/privacy` page.

## Distribution

- Contains in-app purchases: **Yes**
- Visibility: start with **Unlisted**, test one real purchase, then switch to Public.
- Declare yourself a **trader**. The address, email and phone number you verify are shown on the listing in the EU.

## For the reviewers (test instructions)

> Open any YouTube video with comments and click the extension. Agree to the data notice, then choose "Load all comments". Search and export need no account. For AI summaries, sign in with any Google account; it gets 3 summaries and 5 questions.

## After the first upload

1. The dashboard shows the extension's ID. In Google Cloud, add `https://<that ID>.chromiumapp.org/` to the redirect addresses of the sign-in client. Without it, nobody can sign in.
2. In Google Cloud, publish the app ("In production"), so everyone can sign in.
3. When it is live, set `STORE_URL` on the server. The website then shows the install button.
