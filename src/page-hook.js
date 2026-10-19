/*
 * Runs in the page's own JavaScript world at document_start.
 * Threads loads new posts (infinite scroll, navigation) through GraphQL
 * requests. This script copies each response body that contains video data
 * and passes it to the content script as a "tvd:payload" event.
 * It never changes requests or responses, and it never throws into the page.
 */
(() => {
  'use strict';

  if (window.__tvdPageHook) return;
  window.__tvdPageHook = true;

  const EVENT = 'tvd:payload';
  const isApiUrl = (url) => typeof url === 'string' && /graphql|\/ajax\//i.test(url);

  const emit = (text) => {
    if (typeof text === 'string' && text.includes('video_versions')) {
      document.dispatchEvent(new CustomEvent(EVENT, { detail: text }));
    }
  };

  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function fetch(input) {
      const pending = nativeFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : String(input?.url ?? input);
        if (isApiUrl(url)) {
          pending
            .then((response) => response.clone().text())
            .then(emit)
            .catch(() => {});
        }
      } catch {
        // Ignore: the page must get its response even if the copy fails.
      }
      return pending;
    };
  }

  const proto = XMLHttpRequest.prototype;
  const nativeOpen = proto.open;
  const nativeSend = proto.send;
  const requestUrls = new WeakMap();

  function onLoad() {
    try {
      if (this.responseType === '' || this.responseType === 'text') emit(this.responseText);
      else if (this.responseType === 'json' && this.response) emit(JSON.stringify(this.response));
    } catch {
      // Ignore unreadable responses.
    }
  }

  proto.open = function open(method, url) {
    try {
      requestUrls.set(this, String(url));
    } catch {
      // Ignore.
    }
    return nativeOpen.apply(this, arguments);
  };

  proto.send = function send() {
    try {
      if (isApiUrl(requestUrls.get(this))) this.addEventListener('load', onLoad);
    } catch {
      // Ignore.
    }
    return nativeSend.apply(this, arguments);
  };
})();
