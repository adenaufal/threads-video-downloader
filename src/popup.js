'use strict';

const THREADS_URL = /^https:\/\/([a-z0-9-]+\.)*threads\.(com|net)\//i;

const ICONS = {
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" />',
  done: '<path d="m5 12.5 4.5 4.5L19 7.5" />',
  busy: '<path d="M12 4a8 8 0 1 1-8 8" />',
};

const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

const view = document.getElementById('view');
const summary = document.getElementById('summary');
const footer = document.getElementById('footer');
const downloadAllButton = document.getElementById('download-all');
const rowTemplate = document.getElementById('row-template');

let activeTab = null;

init();

async function init() {
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.dataset.i18n);
  }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab;
  if (!tab?.id || !THREADS_URL.test(tab.url || '')) {
    showNotThreads();
    return;
  }
  await loadList();
}

/* ------------------------------------------------------------------ */
/* Loading the list from the content script                           */
/* ------------------------------------------------------------------ */

async function loadList() {
  showState({ title: t('popupLoading'), busy: true });
  let response;
  try {
    response = await chrome.tabs.sendMessage(activeTab.id, { type: 'tvd:list' });
  } catch {
    // No content script in the tab: it opened before the extension was installed or updated.
    showNeedsReload();
    return;
  }
  if (!response?.ok) {
    showNeedsReload();
    return;
  }
  if (!response.items.length) {
    showEmpty();
    return;
  }
  renderList(response.items);
}

function renderList(list) {
  view.setAttribute('aria-busy', 'false');
  summary.textContent = t('popupCount', [String(list.length)]);
  summary.hidden = false;

  const ul = document.createElement('ul');
  ul.className = 'list';
  const rows = list.map((item) => renderRow(item));
  ul.append(...rows.map((row) => row.element));
  view.replaceChildren(ul);

  footer.hidden = list.length < 2;
  downloadAllButton.disabled = false;
  downloadAllButton.textContent = t('popupDownloadAll', [String(list.length)]);
  downloadAllButton.onclick = () => downloadAll(rows);
}

function renderRow(item) {
  const element = rowTemplate.content.firstElementChild.cloneNode(true);
  const image = element.querySelector('img');
  if (item.thumb) {
    image.addEventListener('error', () => (image.hidden = true), { once: true });
    image.src = item.thumb;
  } else {
    image.hidden = true;
  }

  const name = item.username ? `@${item.username}` : t('popupUnknownUser');
  element.querySelector('.user').textContent = name;

  const caption = element.querySelector('.caption');
  if (item.caption) caption.textContent = item.caption;
  else caption.remove();

  const details = [];
  if (item.width && item.height) details.push(`${item.width} × ${item.height}`);
  if (item.index > 0) details.push(t('popupSlide', [String(item.index), String(item.count)]));
  const detailsLine = element.querySelector('.details');
  if (details.length) detailsLine.textContent = details.join(' · ');
  else detailsLine.remove();

  const button = element.querySelector('.row-download');
  button.setAttribute('aria-label', t('popupDownloadAria', [name]));
  const row = { item, element, button };
  setRowState(row, 'idle');
  button.addEventListener('click', () => downloadRow(row));
  return row;
}

/* ------------------------------------------------------------------ */
/* Downloads                                                          */
/* ------------------------------------------------------------------ */

async function requestDownload(item) {
  const { url, username, code, index } = item;
  const response = await chrome.runtime.sendMessage({
    type: 'tvd:download',
    item: { url, username, code, index },
  });
  if (!response?.ok) throw new Error(response?.error || 'Unknown error');
}

async function downloadRow(row) {
  setRowState(row, 'busy');
  try {
    await requestDownload(row.item);
    setRowState(row, 'done');
    return true;
  } catch (error) {
    setRowState(row, 'failed', String(error?.message || error));
    return false;
  }
}

async function downloadAll(rows) {
  downloadAllButton.disabled = true;
  let started = 0;
  for (const row of rows) {
    if (await downloadRow(row)) started += 1;
  }
  downloadAllButton.textContent = t('popupAllStarted', [String(started)]);
  downloadAllButton.disabled = false;
}

function setRowState(row, state, errorText = '') {
  const { button, element } = row;
  const icon = button.querySelector('.icon');
  icon.innerHTML = state === 'busy' ? ICONS.busy : state === 'done' ? ICONS.done : ICONS.download;
  icon.classList.toggle('spin', state === 'busy');
  const labels = { idle: 'popupDownload', busy: 'popupDownload', done: 'popupStarted', failed: 'popupFailed' };
  button.querySelector('.label').textContent = t(labels[state]);
  button.classList.toggle('failed', state === 'failed');
  button.setAttribute('aria-busy', String(state === 'busy'));
  button.disabled = state === 'busy';

  element.querySelector('.row-error')?.remove();
  if (state === 'failed') {
    const line = document.createElement('p');
    line.className = 'row-error';
    line.textContent = errorText;
    element.querySelector('.meta').append(line);
  }
}

/* ------------------------------------------------------------------ */
/* Status views                                                       */
/* ------------------------------------------------------------------ */

function showState({ title, text, action, hint, busy = false }) {
  footer.hidden = true;
  summary.hidden = true;
  view.setAttribute('aria-busy', String(busy));

  const box = document.createElement('div');
  box.className = 'state';
  const heading = document.createElement('h2');
  heading.textContent = title;
  box.append(heading);
  if (text) {
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    box.append(paragraph);
  }
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button primary';
    button.textContent = action.label;
    button.addEventListener('click', action.run);
    box.append(button);
  }
  const nodes = [box];
  if (hint) {
    const paragraph = document.createElement('p');
    paragraph.className = 'hint';
    paragraph.textContent = hint;
    nodes.push(paragraph);
  }
  view.replaceChildren(...nodes);
}

function showNotThreads() {
  showState({
    title: t('popupNotThreadsTitle'),
    text: t('popupNotThreads'),
    action: {
      label: t('popupOpenThreads'),
      run: async () => {
        await chrome.tabs.create({ url: 'https://www.threads.com/' });
        window.close();
      },
    },
    hint: t('popupHint'),
  });
}

function showNeedsReload() {
  showState({
    title: t('popupReloadTitle'),
    text: t('popupNeedsReload'),
    action: { label: t('popupReload'), run: reloadTab },
  });
}

function showEmpty() {
  showState({
    title: t('popupEmpty'),
    text: t('popupEmptyHint'),
    action: { label: t('popupCheckAgain'), run: loadList },
    hint: t('popupHint'),
  });
}

async function reloadTab() {
  showState({ title: t('popupLoading'), busy: true });
  const loaded = waitForTabLoad(activeTab.id);
  await chrome.tabs.reload(activeTab.id);
  await loaded;
  await loadList();
}

function waitForTabLoad(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      setTimeout(resolve, 1000); // Give Threads time to render the posts.
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeout);
    chrome.tabs.onUpdated.addListener(listener);
  });
}
