/*
 * Reads Threads post data (embedded page JSON or GraphQL responses) and
 * returns one item per downloadable video. Shared by the content script, the
 * service worker, and the unit tests, so it must not touch the DOM or the
 * chrome.* APIs.
 *
 * Shape of a Threads post (only the fields used here):
 *   { code, user: { username }, caption: { text }, taken_at,
 *     original_width, original_height, image_versions2: { candidates: [{ url, width }] },
 *     video_versions: [{ type, url, width?, height? }],
 *     carousel_media: [ <same media fields, one entry per slide> ] }
 */
(() => {
  'use strict';

  if (globalThis.TVDMedia) return;

  const MAX_DEPTH = 200;
  const POST_PATH = /\/@([\w.]+)\/post\/([\w-]+)|\/t\/([\w-]+)/;
  const CDN_HOST = /(^|\.)(fbcdn\.net|cdninstagram\.com)$/i;

  /** True for https URLs on the Meta CDN, which hosts the Threads video files. */
  function isCdnUrl(raw) {
    if (typeof raw !== 'string') return false;
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' && CDN_HOST.test(url.hostname);
    } catch {
      return false;
    }
  }

  /** Returns the path part of a URL. Different qualities of one video have different paths. */
  function urlPath(raw) {
    if (typeof raw !== 'string' || !raw) return '';
    try {
      return new URL(raw, 'https://www.threads.com').pathname;
    } catch {
      return '';
    }
  }

  /** Returns { username, code } for a post link such as "/@zuck/post/Ddt7cL5EfUG/media". */
  function parsePostPath(href) {
    const match = POST_PATH.exec(href || '');
    if (!match) return null;
    return { username: match[1] || '', code: match[2] || match[3] };
  }

  // Entries can carry width and height. Without them, Threads lists the best one first.
  function bestVersion(versions) {
    let best = null;
    for (const version of versions) {
      if (!version || typeof version.url !== 'string') continue;
      const area = (version.width || 0) * (version.height || 0);
      if (!best || area > (best.width || 0) * (best.height || 0)) best = version;
    }
    return best;
  }

  function thumbnail(media) {
    const candidates = media.image_versions2?.candidates;
    if (!Array.isArray(candidates) || !candidates.length) return '';
    const sized = candidates.filter((c) => c?.url && c.width).sort((a, b) => a.width - b.width);
    if (sized.length) return (sized.find((c) => c.width >= 160) || sized[sized.length - 1]).url;
    return candidates.find((c) => c?.url)?.url || '';
  }

  function makeItem(post, media, index, count) {
    const best = bestVersion(media.video_versions);
    if (!best) return null;
    return {
      key: urlPath(best.url),
      paths: media.video_versions.map((v) => urlPath(v?.url)).filter(Boolean),
      url: best.url,
      code: post.code,
      username: post.user?.username || '',
      caption: (post.caption?.text || '').slice(0, 280),
      index, // 1-based slide number inside a carousel, 0 for a single video
      count, // number of slides in the post (1 for a single video)
      width: media.original_width || best.width || 0,
      height: media.original_height || best.height || 0,
      thumb: thumbnail(media),
    };
  }

  function itemsFromPost(post) {
    const slides = post.carousel_media;
    if (Array.isArray(slides) && slides.length) {
      return slides
        .map((slide, i) =>
          Array.isArray(slide?.video_versions) && slide.video_versions.length
            ? makeItem(post, slide, i + 1, slides.length)
            : null,
        )
        .filter(Boolean);
    }
    if (Array.isArray(post.video_versions) && post.video_versions.length) {
      const item = makeItem(post, post, 0, 1);
      return item ? [item] : [];
    }
    return [];
  }

  /** Walks any JSON value and returns the video items of every post inside it. */
  function collect(root) {
    const out = [];
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > MAX_DEPTH) return;
      if (Array.isArray(node)) {
        for (const child of node) walk(child, depth + 1);
        return;
      }
      const isPost =
        typeof node.code === 'string' &&
        (Array.isArray(node.video_versions) || Array.isArray(node.carousel_media));
      if (isPost) out.push(...itemsFromPost(node));
      for (const [key, value] of Object.entries(node)) {
        // Slides are handled by itemsFromPost. Quoted and reposted posts are reached through other keys.
        if (isPost && key === 'carousel_media') continue;
        if (value && typeof value === 'object') walk(value, depth + 1);
      }
    };
    walk(root, 0);
    return out;
  }

  /**
   * Parses a response body or a <script type="application/json"> text.
   * Handles the "for (;;);" guard prefix and bodies with one JSON document per line.
   */
  function parsePayload(text) {
    if (typeof text !== 'string' || !text.includes('video_versions')) return [];
    let body = text.trim();
    if (body.startsWith('for (;;);')) body = body.slice('for (;;);'.length);
    try {
      return collect(JSON.parse(body));
    } catch {
      // Not one JSON document. Try one document per line.
    }
    const out = [];
    for (const line of body.split(/\r?\n/)) {
      const part = line.trim();
      if (!part.startsWith('{') || !part.includes('video_versions')) continue;
      try {
        out.push(...collect(JSON.parse(part)));
      } catch {
        // Skip lines that are not complete JSON.
      }
    }
    return out;
  }

  globalThis.TVDMedia = Object.freeze({ collect, isCdnUrl, parsePayload, parsePostPath, urlPath });
})();
