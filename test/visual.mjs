// Visual check in Indonesian: the Download button on a video, and the popup in light and
// dark mode. Saves screenshots and prints the texts that the extension shows.
// Usage: node visual.mjs [<extension-folder>] [<output-folder>]
import path from 'node:path';
import { POSTS, launch, readArgs } from './common.mjs';

const { extension, out } = readArgs('visual');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { context, worker, extId, page, close } = await launch({ extension, locale: 'id-ID', lang: 'id' });
console.log('UI language seen by the extension:', await worker.evaluate(() => chrome.i18n.getUILanguage()));

await page.goto(POSTS.single.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => [...document.querySelectorAll('video')].some((v) => /^https:/.test(v.currentSrc || v.src)), null, { timeout: 45000 });
await sleep(1500);
const video = page.locator('video').first();
await video.scrollIntoViewIfNeeded();
const box = await video.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
const button = page.locator('tvd-overlay .dl.visible');
await button.waitFor({ timeout: 5000 });
console.log('hover button label:', (await button.textContent()).trim(), '| aria-label:', await button.getAttribute('aria-label'));
await sleep(200);
await page.screenshot({ path: path.join(out, 'hover-id.png'), clip: { x: box.x + box.width - 200, y: box.y - 8, width: 208, height: 64 } });

// The real popup asks for the active tab. Here the popup is a tab itself, so point it to the Threads tab.
const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: ['https://*.threads.com/*'] }))[0]?.id);
const popup = await context.newPage();
await popup.addInitScript((id) => {
  const query = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async (info) => (info?.active ? [await chrome.tabs.get(id)] : query(info));
}, tabId);
await popup.setViewportSize({ width: 360, height: 420 });
await popup.goto(`chrome-extension://${extId}/src/popup.html`);
await popup.waitForSelector('.row', { timeout: 15000 });
await sleep(1500); // Thumbnails
console.log('popup lang attribute:', await popup.evaluate(() => document.documentElement.lang));
console.log('popup summary:', await popup.locator('#summary').textContent());
console.log('popup first button:', (await popup.locator('.row-download').first().textContent()).trim());
console.log('popup download all:', await popup.locator('#download-all').textContent());
await popup.screenshot({ path: path.join(out, 'popup-id-light.png'), fullPage: true });
await popup.emulateMedia({ colorScheme: 'dark' });
await sleep(400); // Let the colour transition finish.
await popup.screenshot({ path: path.join(out, 'popup-id-dark.png'), fullPage: true });

await close();
console.log('screenshots:', out);
