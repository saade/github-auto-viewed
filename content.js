const FILE_ANCHOR = /^diff-([0-9a-f]{64})$/;
const INVISIBLE = /[​-‏‪-‮⁠﻿]/g;
const CLICK_DELAY_MS = 150;
const MARKED_KEY = 'github-auto-viewed:marked:';

const hashes = new Map();
let settings = { patterns: '', auto: false };
let loadedPage = null;
let loadSnapshot = null;
let handled = new Set();
let handledPage = '';
let queue = Promise.resolve();
let autoPending = false;
let observerTimer;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pullRequestPath() {
  return location.pathname.match(/^\/[^/]+\/[^/]+\/pull\/\d+(?=\/(?:files|changes)\b)/)?.[0] ?? null;
}

function readMarked(page) {
  try {
    return JSON.parse(sessionStorage.getItem(MARKED_KEY + page)) ?? [];
  } catch {
    return [];
  }
}

function writeMarked(page, ids) {
  if (ids.length) sessionStorage.setItem(MARKED_KEY + page, JSON.stringify(ids));
  else sessionStorage.removeItem(MARKED_KEY + page);
}

async function loadSettings() {
  settings = await chrome.storage.sync.get({ patterns: '', auto: false });
}

async function sha256(text) {
  if (!hashes.has(text)) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    hashes.set(text, [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join(''));
  }
  return hashes.get(text);
}

function pathCandidates(container) {
  const candidates = new Set();
  const add = (value) => {
    const text = value?.replace(INVISIBLE, '').trim();
    if (text && text.length <= 400 && !text.includes('\n')) candidates.add(text);
  };

  add(container.dataset.tagsearchPath);
  for (const el of container.querySelectorAll('[data-tagsearch-path], [data-file-path], [data-path]')) {
    add(el.dataset.tagsearchPath ?? el.dataset.filePath ?? el.dataset.path);
  }
  for (const el of container.querySelectorAll('[title], a, code, h2, h3')) {
    if (candidates.size >= 100) break;
    if (el.closest('table')) continue;
    add(el.getAttribute('title'));
    add(el.textContent);
  }
  return candidates;
}

// GitHub anchors every file as diff-<sha256(path)>, in both the classic and the React diff views,
// so a candidate is only trusted when its hash matches the anchor.
async function resolvePath(container, expectedHash) {
  for (const candidate of pathCandidates(container)) {
    if ((await sha256(candidate)) === expectedHash) return candidate;
  }
  return null;
}

function controlLabel(el) {
  return (el.getAttribute('aria-label') || el.labels?.[0]?.textContent || el.textContent || '').trim();
}

function isViewed(el) {
  if (el instanceof HTMLInputElement) return el.checked;
  const state = el.getAttribute('aria-pressed') ?? el.getAttribute('aria-checked');
  if (state !== null) return state === 'true';
  const label = controlLabel(el);
  if (/^mark (?:file )?as viewed/i.test(label)) return false;
  if (/^(?:unmark|mark (?:file )?as (?:not |un)viewed)/i.test(label)) return true;
  return null;
}

function findViewedControl(container) {
  const classic = container.querySelector('input.js-reviewed-checkbox');
  if (classic) return classic;
  for (const el of container.querySelectorAll('button, [role="checkbox"], input[type="checkbox"]')) {
    if (!el.closest('table') && /\bviewed\b/i.test(controlLabel(el))) return el;
  }
  return null;
}

async function markMatching(source) {
  await loadSettings();
  const page = pullRequestPath();
  if (source === 'auto' && (!loadSnapshot?.auto || !settings.auto || loadSnapshot.page !== page)) {
    return { files: 0, matched: [], marked: [] };
  }
  const result = { files: 0, matched: [], marked: [] };
  if (!page) return result;

  if (page !== handledPage) {
    handled = new Set();
    handledPage = page;
  }

  const rules = GlobMatcher.compile(source === 'auto' ? loadSnapshot.patterns : settings.patterns);
  if (!rules.length) return result;

  for (const container of document.querySelectorAll('[id^="diff-"]')) {
    const hash = container.id.match(FILE_ANCHOR)?.[1];
    if (!hash) continue;

    const control = findViewedControl(container);
    if (!control) continue;
    result.files++;

    const path = await resolvePath(container, hash);
    if (!path || !GlobMatcher.matches(rules, path)) continue;
    result.matched.push(path);

    if (source === 'auto' && handled.has(container.id)) continue;
    handled.add(container.id);

    if (isViewed(control) !== false) continue;
    control.click();
    result.marked.push(path);
    writeMarked(page, [...new Set([...readMarked(page), container.id])]);
    await sleep(CLICK_DELAY_MS);
  }

  return result;
}

async function unmarkUnmatched({ dryRun }) {
  await loadSettings();
  const page = pullRequestPath();
  const result = { unmatched: 0, unmarked: 0 };
  if (!page) return result;

  const rules = GlobMatcher.compile(settings.patterns);
  const unmarkedIds = new Set();
  for (const container of document.querySelectorAll('[id^="diff-"]')) {
    const hash = container.id.match(FILE_ANCHOR)?.[1];
    const control = hash && findViewedControl(container);
    if (!control || isViewed(control) !== true) continue;

    const path = await resolvePath(container, hash);
    if (!path || GlobMatcher.matches(rules, path)) continue;
    result.unmatched++;
    if (dryRun) continue;

    control.click();
    unmarkedIds.add(container.id);
    result.unmarked++;
    await sleep(CLICK_DELAY_MS);
  }

  writeMarked(page, readMarked(page).filter((id) => !unmarkedIds.has(id)));
  return result;
}

async function unmarkOwn() {
  const page = pullRequestPath();
  const result = { unmarked: 0, remaining: 0 };
  if (!page) return result;

  const remaining = [];
  for (const id of readMarked(page)) {
    const container = document.getElementById(id);
    const control = container && findViewedControl(container);
    if (!control) {
      remaining.push(id);
      continue;
    }
    handled.add(id);
    if (isViewed(control) !== true) continue;
    control.click();
    result.unmarked++;
    await sleep(CLICK_DELAY_MS);
  }

  writeMarked(page, remaining);
  result.remaining = remaining.length;
  return result;
}

function enqueue(task) {
  queue = queue.then(task).catch((error) => {
    console.error('[GitHub Auto Viewed]', error);
    return { files: 0, matched: [], marked: [], error: String(error) };
  });
  return queue;
}

function scheduleAuto() {
  if (autoPending) return;
  autoPending = true;
  enqueue(() => markMatching('auto')).finally(() => {
    autoPending = false;
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const page = pullRequestPath();
  const tasks = {
    mark: () => markMatching('manual'),
    undo: unmarkOwn,
    'count-unmatched': () => unmarkUnmatched({ dryRun: true }),
    'unmark-unmatched': () => unmarkUnmatched({ dryRun: false }),
  };
  if (message?.type !== 'status' && !tasks[message?.type]) return false;
  if (!page) {
    sendResponse({ error: 'not-pull-request' });
    return false;
  }
  if (message.type === 'status') {
    sendResponse({ ownMarked: readMarked(page).length });
    return false;
  }
  enqueue(tasks[message.type]).then((result) => sendResponse({ ...result, ownMarked: readMarked(page).length }));
  return true;
});

// Automatic marking uses the settings captured when the files page loaded, so saving patterns
// never acts on a page that is already open. Turning it off still applies immediately.
async function onPageChange() {
  const page = pullRequestPath();
  if (page === loadedPage) return;
  loadedPage = page;
  loadSnapshot = null;
  if (!page) return;
  await loadSettings();
  if (pullRequestPath() !== page) return;
  loadSnapshot = { page, auto: settings.auto, patterns: settings.patterns };
  if (loadSnapshot.auto) scheduleAuto();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.auto) settings.auto = changes.auto.newValue;
});

new MutationObserver(() => {
  clearTimeout(observerTimer);
  observerTimer = setTimeout(() => {
    if (pullRequestPath() !== loadedPage) onPageChange();
    else if (loadSnapshot?.auto && settings.auto) scheduleAuto();
  }, 300);
}).observe(document.body, { childList: true, subtree: true });

onPageChange();
