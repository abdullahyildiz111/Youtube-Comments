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
> Open a video and the extension loads the whole comment section by itself, replies included, without scrolling. This is on by default and free. Then you can:
>
> • Get an AI summary of the comments and replies in one paragraph, in the language you choose
> • Find any comment by word, username or timestamp
> • Ask questions, such as "What are people complaining about?"
> • Download everything to Excel or Google Sheets (CSV), or as a PDF
> • Sort by Top or Newest
> • See the same comments as YouTube's Top view, or turn on Show spam to list the ones it leaves out
> • Switch between light and dark mode
>
> WHO IT HELPS
> Viewers who want the main points of a long comment section. Creators who want to know what their audience liked or asked. Students, researchers and marketers who need feedback as data.
>
> It summarizes the comments, not the video itself.
>
> FREE
> Loading all comments automatically, sorting, searching and exporting are free and need no account. Your first 3 AI summaries need no account either. Sign in with Google to get 3 AI summaries and 5 questions every month.
>
> PAID PLANS
> Starter is $5 a month for 300 videos. Pro is $15 a month for 3,000 videos and exporting comments. Unlimited is $75 a month with no monthly number of videos. Plans renew every month until you cancel. Payments are not refundable once the subscription starts. See our website for the plans and the refund policy.
>
> YOUR DATA
> The extension works only on YouTube. Loading, searching and exporting happen in your browser. Comments and the video title are sent to our server and an AI service only for an AI summary or answer, and we do not store them. If you sign in, we store your name, email, profile picture, plan and usage. We never sell your data.
>
> AI can make mistakes, so check the comments before you rely on an answer.
>
> The paid plan is sold by the developer of this extension through the reseller Polar, not by Google. Polar handles the payments. This extension is not affiliated with YouTube or Google.

The paid plan has to be for sale when this text goes live. Until then, leave out "PAID PLAN" and the sentences about Polar,
and answer **No** to in-app purchases below.

- Category: **Tools**
- Language: English
- Store icon: `icon-128.png`
- Screenshots: `screenshot-1.png`, `screenshot-2.png`, `screenshot-3.png`, `screenshot-4.png`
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

> 1. Open a YouTube video with comments. If the tab was open before you installed the extension, refresh it. Click the extension. There is no opening screen, and nothing is read on YouTube before this first click.
> 2. All comments load by themselves, because "Auto" is on by default. "Auto" and "Dark mode" are at the top of the account menu, the last button in the header. "Load all" does the same by hand. Loading, sorting, searching and exporting run in the browser and need no account.
> 3. "Show spam" is off by default, so the list under Top matches YouTube's Top view. Turn it on to list the comments that view leaves out.
> 4. "Summarize all comments" works 3 times without an account. It sends the video's title and comments to our server and an AI service. Without the paid plan, no summary is ever made automatically.
> 5. For questions and more summaries, open the account menu, tick "I agree to the Terms and Privacy Policy" in the row below the Google button, and sign in with any Google account. The button works only after the tick. A free account gets 3 summaries and 5 questions a month.

## After the first upload

1. The dashboard shows the extension's ID. In Google Cloud, add `https://<that ID>.chromiumapp.org/` to the redirect addresses of the sign-in client. Without it, nobody can sign in.
2. In Google Cloud, publish the app ("In production"), so everyone can sign in.
3. When it is live, set `STORE_URL` on the server. The website then shows the install button.
