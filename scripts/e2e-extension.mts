// Headed Chromium + unpacked extension. Run on a machine YouTube does not
// block (this cloud VM usually gets HTTP 403).
//
//   npm run build
//   npx playwright install chromium   # first time only
//   npx tsx scripts/e2e-extension.mts NZfhfG7znAQ --hl=tr [--scroll=60] [--shots=folder]
//
// Opens the watch page and the popup, agrees to the consent screen, clicks Load
// all, and compares what the popup lists with Show spam off, on and sorted by
// Newest with the threads on the YouTube page, which is scrolled to its end or
// for --scroll seconds.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const extensionPath = join(root, '.output', 'chrome-mv3');
const args = process.argv.slice(2);
const videoId = args.find((arg) => !arg.startsWith('--'));
const hl = args.find((arg) => arg.startsWith('--hl='))?.split('=')[1] ?? 'tr';
const pageSeconds = Number(args.find((arg) => arg.startsWith('--scroll='))?.split('=')[1] ?? 60);
const shots = args.find((arg) => arg.startsWith('--shots='))?.split('=')[1];
if (!videoId) {
  throw new Error('usage: e2e-extension.mts <videoId> [--hl=tr] [--scroll=60] [--shots=folder]');
}
if (!existsSync(join(extensionPath, 'manifest.json'))) {
  throw new Error(`Build the extension first: npm run build (missing ${extensionPath})`);
}

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    console.error('Installing playwright…');
    const install = spawnSync('npm', ['install', '-D', 'playwright'], {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (install.status !== 0) throw new Error('npm install playwright failed');
    const browsers = spawnSync('npx', ['playwright', 'install', 'chromium'], {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (browsers.status !== 0) throw new Error('playwright install chromium failed');
    return import('playwright');
  }
}

const { chromium } = await loadPlaywright();
const userDataDir = mkdtempSync(join(tmpdir(), 'cc-e2e-'));
const context = await chromium.launchPersistentContext(userDataDir, {
  // Extensions need a headed context in Chromium.
  headless: false,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
  ],
});

interface Report {
  capturedCount: number;
  fetchedAll: boolean;
  truncated: boolean;
  totalCommentsLabel: string | null;
  knowsTopView: boolean;
  spamOff: { threads: number; comments: number };
  spamOn: { threads: number; comments: number };
}

try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extension = worker.url().split('/')[2];
  const page = await context.newPage();
  const url = `https://www.youtube.com/watch?v=${videoId}&hl=${hl}&persist_hl=1`;
  console.log(`opening ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForSelector('ytd-watch-flexy[video-id]', { timeout: 60_000 });

  // A window of its own. As a tab, it would put the video in the background.
  const opened = context.waitForEvent('page');
  await worker.evaluate(async (popupUrl) => {
    const { chrome } = globalThis as any;
    const [tab] = await chrome.tabs.query({ url: '*://*.youtube.com/watch*' });
    await chrome.windows.create({
      url: `${popupUrl}?detached=1&windowId=${tab.windowId}&tabId=${tab.id}`,
      type: 'popup',
      width: 460,
      height: 900,
    });
  }, `chrome-extension://${extension}/popup.html`);
  const popup = await opened;
  const agree = popup.locator('.consent .primary-button');
  const loadAll = popup.locator('.load-actions .secondary-button, .comment-tools button:nth-of-type(3)');
  await agree.or(loadAll).first().waitFor();
  if (await agree.count()) await agree.click();
  await loadAll.first().click();

  const readReport = () =>
    page.evaluate((): Report | null => {
      window.dispatchEvent(new CustomEvent('comment-catcher:request-diagnostics'));
      const text = document.getElementById('comment-catcher-diagnostics')?.textContent;
      return text ? JSON.parse(text) : null;
    });
  const deadline = Date.now() + 600_000;
  let report = await readReport();
  while (!report?.fetchedAll || report.capturedCount === 0) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for a finished crawl.');
    await page.waitForTimeout(500);
    report = await readReport();
  }

  const show = async (name: string) => {
    await popup.waitForTimeout(700);
    if (shots) {
      await popup.locator('.comments-section').scrollIntoViewIfNeeded();
      await popup.screenshot({ path: join(shots, `${videoId}-${name}.png`) });
    }
    const toggle = popup.locator('.comment-tools .switch-row');
    return {
      card: (await popup.locator('.video-counts').innerText()).replace(/\s+/g, ' '),
      note: await popup.locator('.section-heading .note').innerText(),
      switch: `${(await toggle.locator('input').isChecked()) ? 'on' : 'off'}${(await toggle.locator('input').isDisabled()) ? ', locked' : ''}`,
      switchTitle: await toggle.getAttribute('title'),
      // The list only draws what is in view once there are more than 40 threads.
      authors: await popup.locator('.comment-list .comment-thread').evaluateAll((threads) =>
        threads.slice(0, 40).map((thread) => thread.textContent?.match(/@[\p{L}\p{N}._-]+/u)?.[0] ?? ''),
      ),
    };
  };
  const toggle = popup.locator('.comment-tools .switch-row .switch-track');
  const off = await show('off');
  await toggle.click();
  const on = await show('on');
  await toggle.click();
  const offAgain = await show('off-again');
  await popup.locator('.section-heading button').first().click();
  await popup.locator('.section-heading [role="option"], .section-heading [role^="menuitem"]').nth(1).click();
  const newest = await show('newest');

  // What the page itself shows. YouTube loads no comments in a covered window.
  await page.bringToFront();
  const readPage = () =>
    page.evaluate(() => {
      const comments = document.querySelector('ytd-comments#comments');
      const threads = [...(comments?.querySelectorAll('ytd-comment-thread-renderer') ?? [])];
      return {
        closingLine:
          comments?.textContent
            ?.match(/[^\n]*(?:En iyiler seçildiğinde|Top is selected)[^\n]*/)?.[0]
            .trim() ?? null,
        header: document.querySelector('ytd-comments-header-renderer #count')?.textContent?.trim(),
        threads: threads.length,
        authors: threads
          .slice(0, 40)
          .map((thread) => thread.querySelector('#author-text')?.textContent?.trim()),
      };
    });
  await page.mouse.move(300, 500);
  let onPage = await readPage();
  for (const end = Date.now() + pageSeconds * 1000; !onPage.closingLine && Date.now() < end; ) {
    await page.mouse.wheel(0, 6_000);
    await page.waitForTimeout(250);
    onPage = await readPage();
  }

  console.log(JSON.stringify({ report: { ...report, threads: undefined }, onPage, off, on, offAgain, newest }, null, 1));
  if (onPage.closingLine && onPage.threads !== report.spamOff.threads) {
    throw new Error(`YouTube shows ${onPage.threads} threads, the popup ${report.spamOff.threads}.`);
  }
} finally {
  await context.close();
  rmSync(userDataDir, { recursive: true, force: true });
}
