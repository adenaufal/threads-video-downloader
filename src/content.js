/*
 * Content script (isolated world), loaded after media.js.
 * - Collects video data from the page JSON and from page-hook.js events.
 * - Shows a Download button over the video under the mouse pointer.
 * - Answers "tvd:list" requests from the popup.
 */
(() => {
  'use strict';

  if (globalThis.__tvdContent) return;
  globalThis.__tvdContent = true;

  const { isCdnUrl, parsePayload, parsePostPath, urlPath } = globalThis.TVDMedia;
  const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

  /* ---------------------------------------------------------------- */
  /* Video data store                                                 */
  /* ---------------------------------------------------------------- */

  const MAX_ITEMS = 3000;
  const items = new Map(); // item.key -> item
  const pathToKey = new Map(); // path of any quality -> item.key
  const scannedScripts = new WeakSet();

  function addItems(list) {
    for (const item of list) {
      if (!item.key) continue;
      const known = items.get(item.key);
      items.set(item.key, known ? { ...known, ...item, username: item.username || known.username } : item);
      for (const path of item.paths) pathToKey.set(path, item.key);
    }
    while (items.size > MAX_ITEMS) {
      const [oldKey, old] = items.entries().next().value;
      items.delete(oldKey);
      for (const path of old.paths) if (pathToKey.get(path) === oldKey) pathToKey.delete(path);
    }
  }

  // Threads puts the data for the first posts into <script type="application/json"> tags.
  function scanScripts() {
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      if (scannedScripts.has(script)) continue;
      scannedScripts.add(script);
      const text = script.textContent;
      if (text && text.includes('video_versions')) addItems(parsePayload(text));
    }
  }

  // Posts loaded later (scroll, navigation) arrive from page-hook.js.
  document.addEventListener('tvd:payload', (event) => {
    if (typeof event.detail === 'string') addItems(parsePayload(event.detail));
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanScripts, { once: true });
  } else {
    scanScripts();
  }

  /* ---------------------------------------------------------------- */
  /* Match a <video> element to its post                              */
  /* ---------------------------------------------------------------- */

  // The post header link ("/@user/post/CODE") comes before the media of the same post.
  function postFromDom(video) {
    for (let node = video.parentElement, depth = 0; node && depth < 40; node = node.parentElement, depth += 1) {
      const found = [];
      for (const link of node.querySelectorAll('a[href*="/post/"], a[href^="/t/"]')) {
        const post = parsePostPath(link.getAttribute('href'));
        if (post) found.push({ post, before: Boolean(link.compareDocumentPosition(video) & Node.DOCUMENT_POSITION_FOLLOWING) });
      }
      if (!found.length) continue;
      if (new Set(found.map((f) => f.post.code)).size === 1) return found[0].post;
      const before = found.filter((f) => f.before);
      return (before.length ? before[before.length - 1] : found[0]).post;
    }
    return parsePostPath(location.pathname);
  }

  function itemsForPost(code) {
    return [...items.values()].filter((item) => item.code === code).sort((a, b) => a.index - b.index);
  }

  const videoSource = (video) => video.currentSrc || video.src || '';

  // A file on the Meta CDN, or a stream/empty source that the post data can resolve.
  function mayHaveFile(video) {
    const src = videoSource(video);
    return !src || src.startsWith('blob:') || isCdnUrl(src);
  }

  /** Returns the items to download for one <video> element (usually one item). */
  function itemsForVideo(video) {
    const src = videoSource(video);
    if (/^https?:/i.test(src)) {
      if (!isCdnUrl(src)) return [];
      const path = urlPath(src);
      const item = items.get(pathToKey.get(path));
      if (item) return [{ ...item, url: path === item.key ? src : item.url }];
      const post = postFromDom(video);
      return [
        {
          key: path,
          paths: [path],
          url: src,
          code: post?.code || '',
          username: post?.username || '',
          caption: '',
          index: 0,
          count: 1,
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
          thumb: video.poster || '',
        },
      ];
    }
    // A "blob:" source (streamed video) has no file address. Use the post data instead.
    const post = postFromDom(video);
    return post ? itemsForPost(post.code) : [];
  }

  /* ---------------------------------------------------------------- */
  /* List for the popup                                               */
  /* ---------------------------------------------------------------- */

  function listVideos() {
    scanScripts();
    const out = [];
    const seen = new Set();
    const push = (item) => {
      if (item?.url && !seen.has(item.key)) {
        seen.add(item.key);
        out.push(item);
      }
    };

    // Posts on screen, in page order. Old data from earlier pages is left out.
    const codes = new Set();
    const pageCode = parsePostPath(location.pathname)?.code;
    if (pageCode) codes.add(pageCode);
    for (const link of document.querySelectorAll('a[href*="/post/"], a[href^="/t/"]')) {
      const code = parsePostPath(link.getAttribute('href'))?.code;
      if (code) codes.add(code);
    }

    const byCode = new Map();
    for (const item of items.values()) {
      if (!byCode.has(item.code)) byCode.set(item.code, []);
      byCode.get(item.code).push(item);
    }
    for (const code of codes) {
      for (const item of (byCode.get(code) || []).sort((a, b) => a.index - b.index)) push(item);
    }
    for (const video of document.querySelectorAll('video')) {
      for (const item of itemsForVideo(video)) push(item);
    }
    return out.map(({ key, url, code, username, caption, index, count, width, height, thumb }) => ({
      key, url, code, username, caption, index, count, width, height, thumb,
    }));
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'tvd:list') sendResponse({ ok: true, items: listVideos() });
    return false;
  });

  /* ---------------------------------------------------------------- */
  /* Download button over the hovered video                           */
  /* ---------------------------------------------------------------- */

  const ICONS = {
    download:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" /></svg>',
    done: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>',
    busy: '<svg viewBox="0 0 24 24" aria-hidden="true" class="spin"><path d="M12 4a8 8 0 1 1-8 8" /></svg>',
  };

  const STYLE = `
    :host { all: initial; }
    .dl {
      position: fixed;
      top: 0;
      left: 0;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      box-sizing: border-box;
      height: 32px;
      padding: 0 12px 0 10px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 999px;
      background: rgba(16, 16, 16, 0.78);
      color: #f3f5f7;
      font: 600 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      letter-spacing: 0;
      white-space: nowrap;
      cursor: pointer;
      opacity: 0;
      visibility: hidden;
      transition: opacity 120ms ease-out, visibility 0s linear 120ms, background-color 120ms ease-out;
    }
    .dl.visible {
      opacity: 1;
      visibility: visible;
      transition: opacity 120ms ease-out, visibility 0s, background-color 120ms ease-out;
    }
    .dl:hover { background: rgba(16, 16, 16, 0.92); }
    .dl:focus-visible { outline: 2px solid #f3f5f7; outline-offset: 2px; }
    .dl[aria-busy="true"] { cursor: progress; }
    .dl.compact { width: 32px; padding: 0; justify-content: center; }
    .dl.compact .label { display: none; }
    .icon { display: inline-flex; }
    svg {
      width: 16px;
      height: 16px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .spin { animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    .toast {
      position: fixed;
      left: 50%;
      bottom: 24px;
      box-sizing: border-box;
      max-width: min(420px, calc(100vw - 32px));
      padding: 10px 14px;
      border-radius: 10px;
      background: #101010;
      color: #f3f5f7;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
      font: 500 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      opacity: 0;
      visibility: hidden;
      transform: translate(-50%, 6px);
      transition: opacity 160ms ease-out, transform 160ms ease-out, visibility 0s linear 160ms;
    }
    .toast.visible {
      opacity: 1;
      visibility: visible;
      transform: translate(-50%, 0);
      transition: opacity 160ms ease-out, transform 160ms ease-out, visibility 0s;
    }
    .toast.error { border-left: 3px solid #ff6b6b; }
    @media (prefers-reduced-motion: reduce) {
      .dl, .dl.visible, .toast, .toast.visible { transition: none; }
      .spin { animation-duration: 2.4s; }
    }
  `;

  let ui = null;
  let target = null; // the <video> under the pointer
  let pointer = null; // last pointer position in viewport pixels
  let frame = 0;
  let busy = false;
  let resetTimer = 0;

  function buildUi() {
    const host = document.createElement('tvd-overlay');
    host.setAttribute(
      'style',
      'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483647 !important;',
    );
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}</style>
      <button class="dl" type="button" tabindex="-1"><span class="icon"></span><span class="label"></span></button>
      <div class="toast" role="status" aria-live="polite"></div>`;
    const button = root.querySelector('.dl');
    button.setAttribute('aria-label', t('btnDownloadLabel'));
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (target) downloadFrom(target);
    });
    const parts = {
      host,
      button,
      icon: root.querySelector('.icon'),
      label: root.querySelector('.label'),
      toast: root.querySelector('.toast'),
      toastTimer: 0,
    };
    setButtonState(parts, 'idle');
    return parts;
  }

  function getUi() {
    ui ||= buildUi();
    if (!ui.host.isConnected) document.documentElement.appendChild(ui.host);
    return ui;
  }

  function setButtonState(parts, state) {
    const icon = state === 'busy' ? ICONS.busy : state === 'done' ? ICONS.done : ICONS.download;
    parts.icon.innerHTML = icon;
    parts.label.textContent = state === 'done' ? t('btnStarted') : t('btnDownload');
    parts.button.setAttribute('aria-busy', String(state === 'busy'));
  }

  // The part of an element that is not cut off by scrolling or clipping ancestors.
  function visibleBox(element) {
    const rect = element.getBoundingClientRect();
    let { left, top, right, bottom } = rect;
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node);
      const clipX = style.overflowX !== 'visible';
      const clipY = style.overflowY !== 'visible';
      if (!clipX && !clipY) continue;
      const box = node.getBoundingClientRect();
      if (clipX) {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (clipY) {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    left = Math.max(left, 0);
    top = Math.max(top, 0);
    right = Math.min(right, window.innerWidth);
    bottom = Math.min(bottom, window.innerHeight);
    if (right - left < 40 || bottom - top < 40) return null;
    return { left, top, right, bottom, width: right - left };
  }

  function videoAt(x, y) {
    let best = null;
    for (const video of document.getElementsByTagName('video')) {
      const rect = video.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      if (!mayHaveFile(video)) continue;
      const box = visibleBox(video);
      if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
      const area = box.width * (box.bottom - box.top);
      if (!best || area < best.area) best = { video, box, area };
    }
    return best;
  }

  function hideButton() {
    target = null;
    ui?.button.classList.remove('visible');
  }

  function update() {
    frame = 0;
    const hit = pointer && videoAt(pointer.x, pointer.y);
    if (!hit) return hideButton();

    const parts = getUi();
    if (hit.video !== target && !busy) {
      clearTimeout(resetTimer);
      setButtonState(parts, 'idle');
    }
    target = hit.video;
    parts.button.classList.toggle('compact', hit.box.width < 200);
    const width = parts.button.offsetWidth;
    const height = parts.button.offsetHeight;
    const top = Math.round(hit.box.top + 10);
    if (top + height > hit.box.bottom - 4) return hideButton();
    parts.button.style.left = `${Math.round(hit.box.right - width - 10)}px`;
    parts.button.style.top = `${top}px`;
    parts.button.classList.add('visible');
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  const passive = { capture: true, passive: true };
  window.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType === 'touch') return;
      pointer = { x: event.clientX, y: event.clientY };
      schedule();
    },
    passive,
  );
  window.addEventListener('scroll', schedule, passive);
  window.addEventListener('resize', schedule, passive);
  window.addEventListener(
    'mouseout',
    (event) => {
      if (event.relatedTarget) return;
      pointer = null;
      schedule();
    },
    passive,
  );
  window.addEventListener('blur', () => {
    pointer = null;
    schedule();
  });

  /* ---------------------------------------------------------------- */
  /* Downloading                                                      */
  /* ---------------------------------------------------------------- */

  function showToast(text, isError = false) {
    const parts = getUi();
    parts.toast.textContent = text;
    parts.toast.classList.toggle('error', isError);
    parts.toast.classList.add('visible');
    clearTimeout(parts.toastTimer);
    parts.toastTimer = setTimeout(() => parts.toast.classList.remove('visible'), isError ? 6000 : 3000);
  }

  function errorText(error) {
    const text = String(error?.message || error);
    if (!chrome.runtime?.id || /context invalidated/i.test(text)) return t('errorReload');
    return t('toastFailed', [text]);
  }

  async function downloadFrom(video) {
    if (busy) return;
    scanScripts();
    const list = itemsForVideo(video);
    if (!list.length) {
      showToast(t('errorNoVideo'), true);
      return;
    }
    const parts = getUi();
    busy = true;
    clearTimeout(resetTimer);
    setButtonState(parts, 'busy');
    try {
      // One message per file: the background starts exactly one download per message.
      let started = 0;
      let lastError = '';
      for (const { url, username, code, index } of list) {
        const response = await chrome.runtime.sendMessage({ type: 'tvd:download', item: { url, username, code, index } });
        if (response?.ok) started += 1;
        else lastError = response?.error || 'Unknown error';
      }
      if (!started) throw new Error(lastError);
      setButtonState(parts, 'done');
      resetTimer = setTimeout(() => setButtonState(parts, 'idle'), 1600);
      if (lastError) showToast(t('toastFailed', [lastError]), true);
      else showToast(started > 1 ? t('toastStartedMany', [String(started)]) : t('toastStarted'));
    } catch (error) {
      setButtonState(parts, 'idle');
      showToast(errorText(error), true);
    } finally {
      busy = false;
    }
  }
})();
