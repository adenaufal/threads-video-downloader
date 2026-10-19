// Tries to trigger a Chromium problem. Inside the extension's service worker, download B
// starts a given time after download A. Both URLs get HTTP 403 from the Meta CDN. In our
// runs with Playwright's Chromium 156, a delay of 0 ms often made Chromium restart the
// service worker: the call did not return, and the worker did not answer the ping. The
// problem is intermittent: in one series, 6 of 8 runs at 0 ms showed it. With 50 ms or
// more, it did not occur. Because of this, src/background.js starts downloads one at a
// time. If many runs at 0 ms give no restart, the queue may no longer be necessary.
// Usage: node download-race.mjs [<extension-folder>] [<output-folder>]
//   DELAYS=0,0,0,0,0,50,150,400,1000 sets the delays in ms. Each entry is one run in a new browser.
import path from 'node:path';
import { launch, readArgs } from './common.mjs';

const { extension, out } = readArgs('download-race');
const DELAYS = (process.env.DELAYS || '0,0,0,0,0,50,150,400,1000').split(',').map(Number);
const T0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...args);
const restarts = new Map(); // delay -> { runs, restarts }

for (const [run, delay] of DELAYS.entries()) {
  const { worker, close } = await launch({ extension, downloadDir: path.join(out, `run-${run + 1}-delay-${delay}`) });
  const result = await Promise.race([
    worker
      .evaluate(async (ms) => {
        const url = (n) => `https://scontent.cdninstagram.com/o1/v/t16/f2/m84/tvd-race-${n}.mp4?x=1`;
        const a = await chrome.downloads.download({ url: url('a'), filename: 'Threads/a.mp4' });
        await new Promise((resolve) => setTimeout(resolve, ms));
        const [stateA] = await chrome.downloads.search({ id: a });
        const b = await chrome.downloads.download({ url: url('b'), filename: 'Threads/b.mp4' });
        return { a, b, stateAWhenBStarted: `${stateA.state}/${stateA.error || '-'}` };
      }, delay)
      .catch((error) => `evaluate error: ${error.message.split('\n')[0]}`),
    new Promise((resolve) => setTimeout(() => resolve('evaluate timeout (worker stopped?)'), 8000)),
  ]);
  const ping = await Promise.race([
    worker.evaluate(() => 'pong').catch((error) => `ping error: ${error.message.split('\n')[0]}`),
    new Promise((resolve) => setTimeout(() => resolve('ping timeout'), 3000)),
  ]);
  log(`delay ${String(delay).padStart(4)} ms ->`, JSON.stringify(result), '| ping:', ping);
  const count = restarts.get(delay) ?? { runs: 0, restarts: 0 };
  count.runs += 1;
  if (typeof result !== 'object' || ping !== 'pong') count.restarts += 1;
  restarts.set(delay, count);
  await close();
}

console.log('\nRuns in which the service worker restarted or did not answer:');
for (const [delay, count] of restarts) console.log(`  ${String(delay).padStart(4)} ms: ${count.restarts} of ${count.runs}`);
process.exit(0);
