// Shared parts of the browser tests: the public posts they use, the command line, and a
// Chromium profile that loads the unpacked extension.
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Public Threads posts. If Threads removes one, put another post with the same kind of media here. */
export const POSTS = {
  single: { url: 'https://www.threads.com/@zuck/post/DeZtrvAEfEr', username: 'zuck', code: 'DeZtrvAEfEr' },
  // A carousel with 9 slides. Slides 6 and 9 are videos.
  carousel: {
    url: 'https://www.threads.com/@zuck/post/Ddt7cL5EfUG',
    username: 'zuck',
    code: 'Ddt7cL5EfUG',
    videoSlides: [6, 9],
    slideCount: 9,
  },
};

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Reads the command line: [<extension-folder>] [<output-folder>].
 *   <extension-folder>  The folder with manifest.json. Default: the repo root.
 *   <output-folder>     Default: test/output/<name>. Every run writes to a new subfolder
 *                       named after its start time. The tests never delete output.
 */
export function readArgs(name) {
  const extension = path.resolve(process.argv[2] || REPO_ROOT);
  if (!fs.existsSync(path.join(extension, 'manifest.json'))) {
    console.error(`Not an extension folder (no manifest.json): ${extension}`);
    process.exit(2);
  }
  const base = path.resolve(process.argv[3] || fileURLToPath(new URL(`output/${name}`, import.meta.url)));
  const out = path.join(base, new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(out, { recursive: true });
  return { extension, out };
}

/**
 * Starts Playwright's Chromium with the extension in a new temporary profile.
 * With `downloadDir`, Chrome saves downloads there, under the names that the extension gives.
 */
export async function launch({ extension, downloadDir, locale = 'en-US', lang = locale, viewport = { width: 1280, height: 900 } }) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'tvd-test-'));
  if (downloadDir) {
    // Chrome's own download manager uses the file name from chrome.downloads. The DevTools
    // download handler that Playwright installs does not. So set the folder in the profile,
    // then give the downloads back to Chrome (below).
    fs.mkdirSync(downloadDir, { recursive: true });
    fs.mkdirSync(path.join(profile, 'Default'));
    fs.writeFileSync(
      path.join(profile, 'Default', 'Preferences'),
      JSON.stringify({ download: { default_directory: downloadDir, prompt_for_download: false, directory_upgrade: true } }),
    );
  }

  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport,
    locale,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--lang=${lang}`],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const extId = new URL(worker.url()).host;
  const page = context.pages()[0] ?? (await context.newPage());

  if (downloadDir) {
    const cdp = await context.newCDPSession(page);
    const { targetInfo } = await cdp.send('Target.getTargetInfo');
    for (const params of [{ behavior: 'default' }, { behavior: 'default', browserContextId: targetInfo.browserContextId }]) {
      await cdp.send('Browser.setDownloadBehavior', params).catch((error) => console.warn('setDownloadBehavior failed:', error.message));
    }
  }

  /** Closes the browser and deletes the temporary profile. */
  async function close() {
    await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 15000))]);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      console.warn(`Could not delete the temporary profile ${profile}: ${error.message}`);
    }
  }

  return { context, worker, extId, page, close };
}
