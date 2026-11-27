const FILE_ANCHOR = /^diff-([0-9a-f]{64})$/;
const INVISIBLE = /[​-‏‪-‮⁠﻿]/g;
const CLICK_DELAY_MS = 150;

const hashes = new Map();
let settings = { patterns: '', auto: false };
let handled = new Set();
let handledPage = '';
let queue = Promise.resolve();
let autoPending = false;
let observerTimer;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pullRequestPath() {
  return location.pathname.match(/^\/[^/]+\/[^/]+\/pull\/\d+(?=\/(?:files|changes)\b)/)?.[0] ?? null;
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
  const result = { files: 0, matched: [], marked: [] };
  if (!page) return result;

  if (page !== handledPage) {
    handled = new Set();
    handledPage = page;
  }

  const rules = GlobMatcher.compile(settings.patterns);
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
    await sleep(CLICK_DELAY_MS);
  }

  return result;
}

function enqueue(source) {
  queue = queue.then(() => markMatching(source)).catch((error) => {
    console.error('[GitHub Auto Viewed]', error);
    return { files: 0, matched: [], marked: [], error: String(error) };
  });
  return queue;
}

function scheduleAuto() {
  if (autoPending) return;
  autoPending = true;
  enqueue('auto').finally(() => {
    autoPending = false;
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'mark') return false;
  if (!pullRequestPath()) {
    sendResponse({ error: 'not-pull-request' });
    return false;
  }
  enqueue('manual').then(sendResponse);
  return true;
});

chrome.storage.onChanged.addListener(async (_changes, area) => {
  if (area !== 'sync') return;
  await loadSettings();
  if (settings.auto && pullRequestPath()) scheduleAuto();
});

new MutationObserver(() => {
  if (!settings.auto || !pullRequestPath()) return;
  clearTimeout(observerTimer);
  observerTimer = setTimeout(scheduleAuto, 300);
}).observe(document.body, { childList: true, subtree: true });

(async () => {
  await loadSettings();
  if (settings.auto && pullRequestPath()) scheduleAuto();
})();
