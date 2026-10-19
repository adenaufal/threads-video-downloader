/*
 * Service worker. Starts the downloads that the content script and the popup
 * ask for. It accepts only video files from the Meta CDN and builds every
 * file name itself.
 */

importScripts('media.js');

const { isCdnUrl } = globalThis.TVDMedia;

const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

function clean(value) {
  return String(value || '')
    .replace(/[^\w.-]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 64);
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** "Threads/<username>_<post code>[_<slide>].mp4", relative to the Downloads folder. */
function buildFilename({ username, code, index }) {
  const slide = Number.isInteger(index) && index > 0 ? `_${index}` : '';
  return `Threads/${clean(username) || 'threads'}_${clean(code) || timestamp()}${slide}.mp4`;
}

async function startDownload(item) {
  if (!isCdnUrl(item?.url)) return { response: { ok: false, error: t('errorBlockedUrl') } };
  try {
    const id = await chrome.downloads.download({
      url: item.url,
      filename: buildFilename(item),
      conflictAction: 'uniquify',
    });
    return { response: { ok: true }, id };
  } catch (error) {
    return { response: { ok: false, error: error?.message || String(error) } };
  }
}

/** Resolves when the download receives its first data or ends, or after `timeout` ms. */
async function firstData(id, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const [item] = await chrome.downloads.search({ id });
    if (!item || item.state !== 'in_progress' || item.bytesReceived > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Downloads start one at a time. In tests, Chromium restarted this worker when a download
// started while the previous one was still connecting and then failed (HTTP 403, for
// example an expired link). The reply goes out at once; only the next download waits.
let queue = Promise.resolve();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'tvd:download' || sender.id !== chrome.runtime.id) return false;
  queue = queue
    .then(async () => {
      const { response, id } = await startDownload(message.item);
      sendResponse(response);
      if (id !== undefined) await firstData(id);
    })
    .catch(() => {});
  return true; // The response is sent asynchronously.
});
