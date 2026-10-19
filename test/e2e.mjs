// End-to-end test: loads the unpacked extension into Playwright's Chromium and
// checks it on real public Threads posts and on a synthetic Threads-like page.
// Usage: node e2e.mjs [<extension-folder>] [<output-folder>]
//   ONLY=ABCD selects sections (A single video, B carousel, C popup, D synthetic page).
//   NOSPY=1 turns off the spy on chrome.downloads.download.
import fs from 'node:fs';
import path from 'node:path';
import { POSTS, launch, readArgs } from './common.mjs';

const { extension: EXT, out: OUT } = readArgs('e2e');
const DL_DIR = path.join(OUT, 'downloads');
const ONLY = process.env.ONLY || 'ABCD';

const SINGLE = POSTS.single;
const CAROUSEL = POSTS.carousel;

const T0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(5)}s]`, ...args);
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` | ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timeout after ${ms} ms: ${label}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
setTimeout(() => {
  log('WATCHDOG: the test took too long');
  process.exit(2);
}, 9 * 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Browser with the extension                                         */
/* ------------------------------------------------------------------ */

log('extension:', EXT);
log('output:', OUT);
const { context, worker: firstWorker, extId, page, close } = await launch({ extension: EXT, downloadDir: DL_DIR });
context.setDefaultTimeout(20000);
log('extension id:', extId);

const watchWorker = (w) => w.on('close', () => log('(service worker closed)'));
watchWorker(firstWorker);
context.on('serviceworker', (w) => {
  log('(service worker started)');
  watchWorker(w);
});

async function sw() {
  const live = context.serviceWorkers().find((w) => w.url().includes(extId));
  if (live) return live;
  log('(no live service worker; waiting for one)');
  return context.waitForEvent('serviceworker');
}
const inWorker = async (fn, arg, label) => withTimeout((await sw()).evaluate(fn, arg), 15000, label);

// Record the options of every chrome.downloads.download() call. NOSPY=1 turns this off.
const NOSPY = process.env.NOSPY === '1';
const spy = NOSPY ? 'off' : await inWorker(
  () => {
    globalThis.__tvdCalls = [];
    const original = chrome.downloads.download;
    chrome.downloads.download = function (options) {
      globalThis.__tvdCalls.push(options);
      return original.apply(this, arguments);
    };
    return chrome.downloads.download === original ? 'not writable' : 'installed';
  },
  undefined,
  'install spy',
);
log('download spy:', spy);
const downloadCalls = async () => (NOSPY ? [] : (await inWorker(() => globalThis.__tvdCalls ?? null, undefined, 'read spy')) ?? []);

const extErrors = [];
const watchErrors = (p) => {
  p.on('pageerror', (error) => {
    if (String(error.stack || '').includes(extId)) extErrors.push(`pageerror: ${error.message}`);
  });
  p.on('console', (message) => {
    if (message.type() === 'error' && (message.location().url || '').includes(extId)) extErrors.push(message.text());
  });
};
watchErrors(page);

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const listFromContent = () =>
  inWorker(
    async () => {
      const [tab] = await chrome.tabs.query({ url: ['https://*.threads.com/*'] });
      return chrome.tabs.sendMessage(tab.id, { type: 'tvd:list' });
    },
    undefined,
    'tvd:list',
  );

async function waitForDownload(expectedPath, timeout = 120000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const items = await inWorker(
      async (p) =>
        (await chrome.downloads.search({})).filter((d) => {
          try {
            return new URL(d.url).pathname === p;
          } catch {
            return false;
          }
        }),
      expectedPath,
      'downloads.search',
    );
    const finished = items.find((d) => d.state !== 'in_progress');
    if (finished) return finished;
    await sleep(500);
  }
  return null;
}

const findVideoByPath = (pathname) =>
  [...document.querySelectorAll('video')].find((v) => {
    try {
      return new URL(v.currentSrc || v.src, location.href).pathname === pathname;
    } catch {
      return false;
    }
  }) || null;

async function hoverVideo(p, expectedPath) {
  const handle = await p.waitForFunction(findVideoByPath, expectedPath, { timeout: 30000 });
  const video = handle.asElement();
  await video.scrollIntoViewIfNeeded();
  await sleep(400);
  const box = await video.boundingBox();
  await p.mouse.move(box.x + box.width / 2 - 5, box.y + box.height / 2 - 5);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
  return box;
}

async function overlayButton(p) {
  const button = p.locator('tvd-overlay .dl.visible');
  await button.waitFor({ state: 'visible', timeout: 5000 });
  return button;
}

// Waits until the toast shows a text that matches `pattern`.
async function waitForToast(p, pattern) {
  const toast = p.locator('tvd-overlay .toast.visible').filter({ hasText: pattern });
  await toast.waitFor({ state: 'visible', timeout: 15000 });
  return toast.textContent();
}

async function hideToast(p) {
  await p
    .waitForFunction(() => !document.querySelector('tvd-overlay')?.shadowRoot?.querySelector('.toast.visible'), null, { timeout: 8000 })
    .catch(() => {});
}

/* ------------------------------------------------------------------ */
/* A. Single video post                                               */
/* ------------------------------------------------------------------ */

async function sectionA() {
  log('A: open', SINGLE.url);
  await page.goto(SINGLE.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => [...document.querySelectorAll('video')].some((v) => /^https:/.test(v.currentSrc || v.src)), null, {
    timeout: 45000,
  });
  await sleep(1500);
  await page.keyboard.press('Escape').catch(() => {});

  const list = await listFromContent();
  const item = list?.items?.find((i) => i.code === SINGLE.code);
  check('A1 content script lists the single video post', item, item && `${item.username} ${item.width}x${item.height} index=${item.index}`);
  check('A2 page data gives other posts too', list?.items?.length >= 1, `items=${list?.items?.length}`);
  if (!item) return;

  const box = await hoverVideo(page, item.key);
  const button = await overlayButton(page);
  const bbox = await button.boundingBox();
  check(
    'A3 Download button shows at the top-right corner of the hovered video',
    bbox && Math.abs(bbox.x + bbox.width - (box.x + box.width - 10)) <= 2 && Math.abs(bbox.y - Math.max(box.y, 0) - 10) <= 2,
    `button=${JSON.stringify(bbox)} video=${JSON.stringify(box)}`,
  );
  check('A4 button label is "Download"', (await button.textContent()).trim() === 'Download');
  await page.screenshot({
    path: path.join(OUT, 'hover-single.png'),
    clip: { x: Math.max(box.x - 16, 0), y: Math.max(box.y - 16, 0), width: box.width + 32, height: Math.min(box.height + 32, 900) },
  });

  await button.click();
  const toast = await waitForToast(page, /Download started/);
  check('A5 toast confirms the start', true, toast);
  await page.screenshot({ path: path.join(OUT, 'toast.png') });

  const download = await waitForDownload(item.key);
  const expectedName = path.join('Threads', `${SINGLE.username}_${SINGLE.code}.mp4`);
  check(
    'A6 download completes with the expected file name',
    download?.state === 'complete' && download.filename.endsWith(expectedName),
    download && `state=${download.state} file=${download.filename} size=${download.fileSize} mime=${download.mime} error=${download.error || ''}`,
  );
  const ok =
    download && fs.existsSync(download.filename) && fs.statSync(download.filename).size > 1_000_000 && fs.readFileSync(download.filename).subarray(4, 8).toString() === 'ftyp';
  check('A7 file on disk is a full MP4', ok);
}

/* ------------------------------------------------------------------ */
/* B. Carousel post with video slides                                 */
/* ------------------------------------------------------------------ */

async function sectionB() {
  await page.mouse.move(5, 5);
  log('B: open', CAROUSEL.url);
  await page.goto(CAROUSEL.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.querySelectorAll('img').length > 5, null, { timeout: 45000 });
  await sleep(2500);
  await page.keyboard.press('Escape').catch(() => {});

  const list = await listFromContent();
  const slides = (list?.items || []).filter((i) => i.code === CAROUSEL.code);
  check(
    'B1 content script lists every carousel video with its slide number',
    slides.map((s) => s.index).join(',') === CAROUSEL.videoSlides.join(',') && slides.every((s) => s.count === CAROUSEL.slideCount),
    slides.map((s) => `${s.index}/${s.count}`).join(' '),
  );

  for (const slide of slides) {
    let found = false;
    for (let step = 0; step < 50 && !found; step += 1) {
      found = Boolean(await page.evaluate(findVideoByPath, slide.key));
      if (found) break;
      await page.evaluate(() => {
        const scroller = [...document.querySelectorAll('div')].find(
          (d) => d.scrollWidth > d.clientWidth + 50 && /(auto|scroll)/.test(getComputedStyle(d).overflowX),
        );
        if (!scroller) return;
        scroller.scrollIntoView({ block: 'center' });
        scroller.scrollLeft += 150;
      });
      await sleep(350);
    }
    check(`B2 slide ${slide.index} video element appears after scrolling the carousel`, found);
    if (!found) continue;

    await hideToast(page);
    const box = await hoverVideo(page, slide.key);
    const button = await overlayButton(page);
    if (slide === slides[0]) {
      await page.screenshot({
        path: path.join(OUT, 'hover-carousel.png'),
        clip: { x: Math.max(box.x - 120, 0), y: Math.max(box.y - 16, 0), width: box.width + 240, height: box.height + 32 },
      });
    }
    await button.click();
    const toast = await waitForToast(page, /Download started/);
    const download = await waitForDownload(slide.key);
    const expectedName = path.join('Threads', `${CAROUSEL.username}_${CAROUSEL.code}_${slide.index}.mp4`);
    check(
      `B3 slide ${slide.index} downloads as ${expectedName}`,
      download?.state === 'complete' && download.filename.endsWith(expectedName),
      download && `toast="${toast}" file=${download.filename} size=${download.fileSize}`,
    );
    await page.mouse.move(5, 5);
    await sleep(300);
  }
}

/* ------------------------------------------------------------------ */
/* C. Popup                                                           */
/* ------------------------------------------------------------------ */

async function sectionC() {
  log('C: popup');
  const popupUrl = `chrome-extension://${extId}/src/popup.html`;
  const threadsTabId = await inWorker(async () => (await chrome.tabs.query({ url: ['https://*.threads.com/*'] }))[0]?.id, undefined, 'tab id');

  // The real popup asks for the active tab. Here the popup is a tab itself, so point it to the Threads tab.
  const popup = await context.newPage();
  watchErrors(popup);
  await popup.addInitScript((tabId) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (info) => (info?.active ? [await chrome.tabs.get(tabId)] : query(info));
  }, threadsTabId);
  await popup.setViewportSize({ width: 360, height: 600 });
  await popup.goto(popupUrl);
  await popup.waitForSelector('.row', { timeout: 15000 }).catch(() => {});
  const rows = await popup.locator('.row').count();
  const summary = await popup.locator('#summary').textContent();
  const details = await popup.locator('.row .details').allTextContents();
  check('C1 popup lists the videos of the Threads tab', rows >= 2, `rows=${rows} summary="${summary}" details=${JSON.stringify(details.slice(0, 3))}`);
  const slideText = `Slide ${CAROUSEL.videoSlides[0]} of ${CAROUSEL.slideCount}`;
  check('C2 popup shows slide numbers for carousel items', details.some((d) => d.includes(slideText)), slideText);
  check('C3 "Download all" shows the count', /Download all \(\d+\)/.test(await popup.locator('#download-all').textContent()));
  await popup.screenshot({ path: path.join(OUT, 'popup-light.png'), fullPage: true });
  await popup.emulateMedia({ colorScheme: 'dark' });
  await sleep(400); // Let the colour transition finish.
  await popup.screenshot({ path: path.join(OUT, 'popup-dark.png'), fullPage: true });
  await popup.emulateMedia({ colorScheme: 'light' });

  const before = (await downloadCalls()).length;
  const firstButton = popup.locator('.row-download').first();
  await firstButton.click();
  await popup.locator('.row-download').first().filter({ hasText: 'Started' }).waitFor({ timeout: 10000 }).catch(() => {});
  const label = (await firstButton.textContent()).trim();
  const after = (await downloadCalls()).length;
  check('C4 popup row download starts a download', label === 'Started' && after === before + 1, `label="${label}" calls ${before}->${after}`);
  await popup.close();

  const plain = await context.newPage();
  await plain.setViewportSize({ width: 360, height: 400 });
  await plain.goto(popupUrl);
  const title = await plain.locator('.state h2').textContent({ timeout: 5000 }).catch(() => '');
  check('C5 popup outside Threads explains what to do', /not a Threads page/.test(title), title);
  await plain.screenshot({ path: path.join(OUT, 'popup-not-threads.png'), fullPage: true });
  await plain.close();
}

/* ------------------------------------------------------------------ */
/* D. Synthetic page: GraphQL hook, blob sources, foreign hosts       */
/* ------------------------------------------------------------------ */

const SYNTH1_URL = 'https://scontent.cdninstagram.com/o1/v/t16/f2/m84/tvd-e2e-synth-1.mp4?_nc_ht=test';
const SYNTH2_URLS = [
  'https://scontent.cdninstagram.com/o1/v/t16/f2/m84/tvd-e2e-synth-2a.mp4?x=1',
  'https://scontent.cdninstagram.com/o1/v/t16/f2/m84/tvd-e2e-synth-2c.mp4?x=1',
];
const XHR_BODY =
  'for (;;);' +
  JSON.stringify({
    data: {
      feed: {
        edges: [
          {
            node: {
              thread_items: [
                {
                  post: {
                    code: 'SYNTH1',
                    user: { username: 'tester' },
                    caption: { text: 'Synthetic single video' },
                    original_width: 640,
                    original_height: 360,
                    video_versions: [{ type: 101, url: SYNTH1_URL }],
                  },
                },
              ],
            },
          },
        ],
      },
    },
  });
const FETCH_BODY =
  JSON.stringify({
    data: {
      post: {
        code: 'SYNTH2',
        user: { username: 'carol' },
        caption: { text: 'Synthetic carousel' },
        carousel_media: [
          { original_width: 720, original_height: 900, video_versions: [{ type: 101, url: SYNTH2_URLS[0] }] },
          { image_versions2: { candidates: [] }, video_versions: null },
          { original_width: 720, original_height: 900, video_versions: [{ type: 101, url: SYNTH2_URLS[1] }] },
        ],
      },
    },
  }) +
  '\n' +
  JSON.stringify({ extensions: { is_final: true } });
const SYNTH_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>TVD synthetic</title>
<style>body{font-family:sans-serif;margin:0} .post{margin:24px} video{display:block;width:360px;height:220px;background:#222}</style></head>
<body>
<div class="post"><a href="/@tester/post/SYNTH1">@tester</a><div class="media"><video id="v1" muted></video></div></div>
<div class="post"><a href="/@carol/post/SYNTH2">@carol</a><div class="media"><video id="v2" muted></video></div></div>
<div class="post"><a href="/@mallory/post/EVIL1">@mallory</a><div class="media"><video id="v3" muted src="https://evil.example.com/clip.mp4"></video></div></div>
<script>
  const stream = URL.createObjectURL(new Blob([new Uint8Array(64)], { type: 'video/mp4' }));
  document.getElementById('v1').src = stream;
  document.getElementById('v2').src = stream;
  const xhr = new XMLHttpRequest();
  xhr.open('POST', '/api/graphql');
  xhr.onload = () => { document.body.dataset.xhr = String(xhr.status); };
  xhr.send('doc_id=1');
  fetch('/graphql/query', { method: 'POST', body: 'doc_id=2' })
    .then((r) => r.text())
    .then((t) => { document.body.dataset.fetch = String(t.length); });
</script></body></html>`;

async function hoverElement(p, selector) {
  await p.mouse.move(5, 5);
  await sleep(200);
  const box = await p.locator(selector).boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
  await sleep(250);
}

async function sectionD() {
  log('D: synthetic page');
  await context.route('https://evil.example.com/**', (route) => route.abort());
  await context.route('https://www.threads.com/__tvd_test__', (route) => route.fulfill({ contentType: 'text/html', body: SYNTH_HTML }));
  await context.route('https://www.threads.com/api/graphql', (route) => route.fulfill({ contentType: 'application/json', body: XHR_BODY }));
  await context.route('https://www.threads.com/graphql/query', (route) => route.fulfill({ contentType: 'application/json', body: FETCH_BODY }));

  await page.mouse.move(5, 5);
  await page.goto('https://www.threads.com/__tvd_test__', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.dataset.xhr && document.body.dataset.fetch, null, { timeout: 10000 });
  await sleep(300);

  const list = await listFromContent();
  const codes = (list?.items || []).map((i) => `${i.code}#${i.index}`).join(' ');
  check('D1 XHR and fetch payloads reach the content script', codes === 'SYNTH1#0 SYNTH2#1 SYNTH2#3', codes);

  log('D2: click blob video of a single-video post');
  let start = (await downloadCalls()).length;
  await hoverElement(page, '#v1');
  await (await overlayButton(page)).click();
  let toast = await waitForToast(page, /Download started/).catch((error) => `no toast (${error.message})`);
  let calls = await downloadCalls();
  check(
    'D2 blob video resolves to the file from post data',
    calls.length === start + 1 && calls.at(-1).url === SYNTH1_URL && calls.at(-1).filename === 'Threads/tester_SYNTH1.mp4',
    `toast="${toast}" call=${JSON.stringify(calls.at(-1))}`,
  );

  log('D3: click blob video of a carousel post');
  await hideToast(page);
  start = calls.length;
  await hoverElement(page, '#v2');
  await (await overlayButton(page)).click();
  toast = await waitForToast(page, /downloads started|failed/i).catch((error) => `no toast (${error.message})`);
  log('D3 toast:', toast);
  calls = await downloadCalls();
  const names = calls.slice(start).map((c) => c.filename).join(', ');
  check(
    'D3 blob video in a carousel post downloads every video slide',
    names === 'Threads/carol_SYNTH2_1.mp4, Threads/carol_SYNTH2_3.mp4' && /2 downloads started/.test(toast),
    `toast="${toast}" files=${names}`,
  );

  log('D4: hover a video from a foreign host');
  await hoverElement(page, '#v3');
  await sleep(300);
  check('D4 no button on a video from a foreign host', (await page.locator('tvd-overlay .dl.visible').count()) === 0);

  log('D5/D6: background checks');
  const extPage = await context.newPage();
  await extPage.goto(`chrome-extension://${extId}/src/popup.html`);
  const blocked = await withTimeout(
    extPage.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'tvd:download', item: { url: 'https://evil.example.com/clip.mp4', username: 'x', code: 'y' } }),
    ),
    15000,
    'blocked message',
  );
  check('D5 background refuses URLs outside the Meta CDN', blocked?.ok === false && /not on the Threads video servers/.test(blocked.error), JSON.stringify(blocked));
  const built = await inWorker(
    () => [
      buildFilename({ username: '../../evil', code: 'a/b\\c:d', index: 2 }),
      buildFilename({ username: '', code: '', index: 0 }),
      buildFilename({ username: 'john.doe', code: 'Ab_-9', index: 0 }),
    ],
    undefined,
    'buildFilename',
  );
  check(
    'D6 file names are cleaned',
    built[0] === 'Threads/evil_abcd_2.mp4' && /^Threads\/threads_\d{8}-\d{6}\.mp4$/.test(built[1]) && built[2] === 'Threads/john.doe_Ab_-9.mp4',
    JSON.stringify(built),
  );
  await extPage.close();

  // The synthetic files do not exist on the CDN. Cancel what is left of them.
  await inWorker(
    async () => {
      for (const d of await chrome.downloads.search({ urlRegex: 'tvd-e2e-synth' })) {
        if (d.state === 'in_progress') await chrome.downloads.cancel(d.id);
      }
    },
    undefined,
    'cancel synthetic downloads',
  ).catch((error) => log('cancel failed:', error.message));
}

/* ------------------------------------------------------------------ */

const sections = { A: sectionA, B: sectionB, C: sectionC, D: sectionD };
for (const key of ONLY) {
  try {
    await sections[key]();
  } catch (error) {
    check(`${key} section finished without an exception`, false, error.stack?.split('\n').slice(0, 3).join(' / '));
  }
}

check('E1 no errors from extension scripts', extErrors.length === 0, extErrors.join(' || '));
await close();

const failed = results.filter((r) => !r.ok);
log(`${results.length - failed.length}/${results.length} checks passed`);
log('screenshots and downloads:', OUT);
process.exit(failed.length ? 1 : 0);
