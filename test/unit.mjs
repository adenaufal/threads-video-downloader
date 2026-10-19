// Unit tests for src/media.js. They use made-up Threads data, so they need no browser
// and no network.
// Usage: node unit.mjs [<extension-folder>] [<saved-threads-page.html>]
//   <extension-folder>         The folder with manifest.json. Default: the repo root.
//   <saved-threads-page.html>  Optional. A Threads page that you saved yourself. The tests
//                              then also check every video item found in that page.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const EXT = path.resolve(process.argv[2] || fileURLToPath(new URL('..', import.meta.url)));
const SAVED_PAGE = process.argv[3];

const sandbox = { URL };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(EXT, 'src', 'media.js'), 'utf8'), sandbox);
const { isCdnUrl, parsePayload, parsePostPath, urlPath } = sandbox.TVDMedia;

/** Runs parsePayload on every <script type="application/json"> of a page, as the content script does. */
function itemsFromHtml(html) {
  const scripts = [...html.matchAll(/<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return scripts.flatMap((s) => Array.from(parsePayload(s)));
}

/* ------------------------------------------------------------------ */
/* Made-up page data with the same shape as the JSON in Threads pages  */
/* ------------------------------------------------------------------ */

const CDN = 'https://scontent-xx1-1.cdninstagram.com/o1/v/t16/f2/m84';
const versions = (name) => [
  { type: 101, url: `${CDN}/${name}-hd.mp4?efg=test` },
  { type: 102, url: `${CDN}/${name}-sd.mp4?efg=test` },
  { type: 103, url: `${CDN}/${name}-low.mp4?efg=test` },
];
const images = (name) => ({
  candidates: [
    { width: 1080, height: 1350, url: `${CDN}/${name}-1080.jpg` },
    { width: 320, height: 400, url: `${CDN}/${name}-320.jpg` },
    { width: 150, height: 188, url: `${CDN}/${name}-150.jpg` },
  ],
});
const user = (username) => ({ username, pk: '1' });

const single = {
  code: 'FAKEsingle1',
  user: user('example.user'),
  caption: { text: 'A single video' },
  original_width: 1280,
  original_height: 720,
  image_versions2: images('single'),
  video_versions: versions('single'),
  carousel_media: null,
};
const carousel = {
  code: 'FAKEcarous1',
  user: user('example.user'),
  caption: { text: 'Nine slides, two of them videos' },
  image_versions2: images('carousel'),
  video_versions: null,
  carousel_media: Array.from({ length: 9 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0');
    return {
      code: `FAKEslide${n}`, // Slides have codes too. They must not count as posts.
      original_width: 1080,
      original_height: 1350,
      image_versions2: images(`slide${n}`),
      video_versions: i + 1 === 6 || i + 1 === 9 ? versions(`slide${n}`) : null,
    };
  }),
};
const quoting = {
  code: 'FAKEquote01',
  user: user('example.user'),
  caption: { text: 'Look at this' },
  video_versions: null,
  carousel_media: null,
  text_post_app_info: {
    share_info: {
      quoted_post: {
        code: 'FAKEquoted1',
        user: user('other_user'),
        caption: { text: 'The quoted video' },
        original_width: 720,
        original_height: 1280,
        video_versions: versions('quoted'),
      },
    },
  },
};
const imageOnly = { code: 'FAKEimage01', user: user('example.user'), image_versions2: images('image'), video_versions: null, carousel_media: null };
const noVersions = { code: 'FAKEempty01', user: user('example.user'), video_versions: [] };

const edges = [single, carousel, quoting, imageOnly, noVersions].map((post) => ({ node: { thread_items: [{ post }] } }));
const pageData = {
  require: [
    ['ScheduledServerJS', 'handle', null, [{ __bbox: { require: [['RelayPrefetchedStreamCache', 'next', [], [
      'adp_ProfileThreadsTabQuery',
      { __bbox: { complete: true, result: { data: { mediaData: { edges } } } } },
    ]]] } }]],
  ],
};
const PAGE_HTML = `<!doctype html><html><head>
<script type="application/json" data-sjs>${JSON.stringify({ require: [['ServerJS', 'handle', null, [{ define: [] }]]] })}</script>
<script type="application/json" data-sjs>${JSON.stringify(pageData)}</script>
</head><body></body></html>`;

const pageItems = itemsFromHtml(PAGE_HTML);
const byCode = (code) => pageItems.filter((i) => i.code === code);

/* ------------------------------------------------------------------ */

let failures = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL ${name}\n  ${error.message}`);
  }
};

test('single video post', () => {
  const found = byCode('FAKEsingle1');
  assert.equal(found.length, 1);
  const [item] = found;
  assert.equal(item.username, 'example.user');
  assert.equal(item.index, 0);
  assert.equal(item.count, 1);
  assert.equal(item.width, 1280);
  assert.equal(item.height, 720);
  assert.equal(item.url, single.video_versions[0].url); // Without sizes, the first version is the best.
  assert.equal(item.key, '/o1/v/t16/f2/m84/single-hd.mp4');
  assert.equal(item.caption, 'A single video');
  assert.equal(item.thumb, `${CDN}/single-320.jpg`); // The smallest thumbnail that is 160 px or wider.
});

test('carousel videos keep the parent code and slide number', () => {
  const slides = byCode('FAKEcarous1');
  assert.deepEqual(slides.map((i) => i.index), [6, 9]);
  assert.ok(slides.every((i) => i.count === 9 && i.username === 'example.user' && i.width === 1080));
  assert.equal(pageItems.filter((i) => i.code.startsWith('FAKEslide')).length, 0);
});

test('quoted posts give items, posts without a video do not', () => {
  assert.equal(byCode('FAKEquoted1')[0]?.username, 'other_user');
  assert.deepEqual(pageItems.map((i) => i.code), ['FAKEsingle1', 'FAKEcarous1', 'FAKEcarous1', 'FAKEquoted1']);
});

test('every version path maps to the item', () => {
  for (const item of pageItems) {
    assert.equal(item.paths.length, 3);
    assert.ok(item.paths.includes(item.key));
    assert.ok(item.key.endsWith('.mp4'));
    assert.ok(isCdnUrl(item.url));
  }
});

test('parsePayload handles the guard prefix and one document per line', () => {
  const post = { code: 'ABC_-1', user: { username: 'a.b' }, video_versions: [{ type: 101, url: 'https://x.fbcdn.net/v/one.mp4?a=1' }] };
  const quoted = { code: 'QQQ', user: { username: 'q' }, video_versions: [{ url: 'https://x.fbcdn.net/v/q.mp4' }] };
  const wrapped = { data: { post: { ...post, text_post_app_info: { share_info: { quoted_post: quoted } } } } };
  const codes = (text) => Array.from(parsePayload(text), (i) => i.code);
  const guarded = `for (;;);${JSON.stringify(wrapped)}`;
  assert.deepEqual(codes(guarded), ['ABC_-1', 'QQQ']);
  const multi = `${JSON.stringify({ a: post })}\r\n{"label":"x","data":${JSON.stringify(quoted)}}\n`;
  assert.deepEqual(codes(multi), ['ABC_-1', 'QQQ']);
  assert.deepEqual(codes('{"no":"video"}'), []);
  assert.deepEqual(codes('not json video_versions'), []);
});

test('bestVersion prefers the largest size when sizes are present', () => {
  const post = {
    code: 'SIZE',
    user: { username: 'u' },
    video_versions: [
      { width: 480, height: 270, url: 'https://x.fbcdn.net/small.mp4' },
      { width: 1920, height: 1080, url: 'https://x.fbcdn.net/big.mp4' },
    ],
  };
  const [item] = parsePayload(JSON.stringify(post));
  assert.equal(item.key, '/big.mp4');
  assert.deepEqual([...item.paths], ['/small.mp4', '/big.mp4']);
});

test('parsePostPath and urlPath', () => {
  assert.deepEqual({ ...parsePostPath('/@example.user/post/FAKEcarous1/media') }, { username: 'example.user', code: 'FAKEcarous1' });
  assert.deepEqual({ ...parsePostPath('https://www.threads.com/@a.b_c/post/X-y_Z?xmt=1') }, { username: 'a.b_c', code: 'X-y_Z' });
  assert.deepEqual({ ...parsePostPath('/t/CuXyZ') }, { username: '', code: 'CuXyZ' });
  assert.equal(parsePostPath('/@example.user'), null);
  assert.equal(urlPath('https://a.fbcdn.net/o1/v/x.mp4?y=1'), '/o1/v/x.mp4');
  assert.equal(urlPath(undefined), '');
});

test('isCdnUrl accepts only https Meta CDN hosts', () => {
  assert.equal(isCdnUrl('https://instagram.fkno3-1.fna.fbcdn.net/o1/v/x.mp4?a=1'), true);
  assert.equal(isCdnUrl('https://scontent.cdninstagram.com/v/x.mp4'), true);
  assert.equal(isCdnUrl('http://scontent.cdninstagram.com/v/x.mp4'), false);
  assert.equal(isCdnUrl('https://evil.example.com/x.mp4'), false);
  assert.equal(isCdnUrl('https://fbcdn.net.evil.com/x.mp4'), false);
  assert.equal(isCdnUrl('https://notfbcdn.net/x.mp4'), false);
  assert.equal(isCdnUrl('blob:https://www.threads.com/1234'), false);
  assert.equal(isCdnUrl(undefined), false);
});

if (SAVED_PAGE) {
  test(`saved page ${path.basename(SAVED_PAGE)}`, () => {
    const items = itemsFromHtml(fs.readFileSync(SAVED_PAGE, 'utf8'));
    assert.ok(items.length > 0, 'no video items in the page');
    for (const item of items) {
      assert.ok(isCdnUrl(item.url), `not a Meta CDN URL: ${item.url}`);
      assert.ok(item.paths.includes(item.key), `key not in paths: ${item.key}`);
      assert.match(item.code, /^[\w-]+$/);
      assert.ok(item.index === 0 ? item.count === 1 : item.index <= item.count, `slide ${item.index} of ${item.count}`);
    }
    console.log(`  ${items.length} video items: ${[...new Set(items.map((i) => `@${i.username}/${i.code}`))].join(', ')}`);
  });
}

console.log(failures ? `\n${failures} test(s) failed` : '\nAll unit tests passed');
process.exit(failures ? 1 : 0);
