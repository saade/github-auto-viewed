const patternsField = document.getElementById('patterns');
const saveButton = document.getElementById('save');
const saveState = document.getElementById('save-state');
const autoField = document.getElementById('auto');
const runButton = document.getElementById('run');
const undoButton = document.getElementById('undo');
const unmatchedButton = document.getElementById('unmark-unmatched');
const UNMATCHED_LABEL = unmatchedButton.textContent;
const statusBox = document.getElementById('status');

let savedPatterns = '';
let unmatchedConfirmTimer;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function refreshSaveState() {
  const dirty = patternsField.value !== savedPatterns;
  saveButton.disabled = !dirty;
  saveState.textContent = dirty ? 'Unsaved changes' : '';
  saveState.classList.toggle('dirty', dirty);
}

async function savePatterns() {
  await chrome.storage.sync.set({ patterns: patternsField.value });
  savedPatterns = patternsField.value;
  refreshSaveState();
  saveState.textContent = autoField.checked ? 'Saved. Applies on next load.' : 'Saved';
}

function showStatus(message, { error = false, paths = [] } = {}) {
  statusBox.replaceChildren(document.createTextNode(message));
  statusBox.classList.toggle('error', error);
  if (paths.length) {
    const list = document.createElement('ul');
    for (const path of paths) {
      const item = document.createElement('li');
      item.textContent = path;
      list.append(item);
    }
    statusBox.append(list);
  }
}

function showUndo(count) {
  undoButton.hidden = !count;
  undoButton.textContent = `Unmark ${plural(count ?? 0, 'file')} marked by this extension`;
}

function describe(result) {
  if (result.error === 'not-pull-request') {
    return showStatus("Open a pull request's Files changed tab, then try again.", { error: true });
  }
  if (result.error) return showStatus(`Something went wrong: ${result.error}`, { error: true });
  if (result.files === 0) {
    return showStatus('No files with a Viewed checkbox were found. Make sure you are signed in to GitHub.', { error: true });
  }
  if (result.matched.length === 0) {
    return showStatus(`None of the ${plural(result.files, 'loaded file')} match your patterns.`);
  }
  const skipped = result.matched.length - result.marked.length;
  const summary = [`Marked ${plural(result.marked.length, 'file')} as viewed.`];
  if (skipped) summary.push(`${plural(skipped, 'matching file')} already viewed.`);
  showStatus(summary.join(' '), { paths: result.marked });
}

async function sendToTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    return { error: 'not-pull-request' };
  }
}

async function run() {
  if (!GlobMatcher.compile(patternsField.value).length) {
    showStatus('Add at least one valid pattern first.', { error: true });
    return;
  }
  runButton.disabled = true;
  showStatus('Marking files…');
  try {
    await savePatterns();
    const result = await sendToTab({ type: 'mark' });
    describe(result);
    showUndo(result.ownMarked);
  } finally {
    runButton.disabled = false;
  }
}

async function undo() {
  undoButton.disabled = true;
  showStatus('Unmarking files…');
  try {
    const result = await sendToTab({ type: 'undo' });
    if (result.error) return describe(result);
    const summary = [`Unmarked ${plural(result.unmarked, 'file')}.`];
    if (result.remaining) {
      summary.push(`${plural(result.remaining, 'file')} could not be found on the page. Scroll so they load, then try again.`);
    }
    showStatus(summary.join(' '));
    showUndo(result.ownMarked);
  } finally {
    undoButton.disabled = false;
  }
}

function resetUnmatchedButton() {
  clearTimeout(unmatchedConfirmTimer);
  delete unmatchedButton.dataset.confirm;
  unmatchedButton.textContent = UNMATCHED_LABEL;
}

async function unmarkUnmatched() {
  unmatchedButton.disabled = true;
  try {
    if (unmatchedButton.dataset.confirm) {
      resetUnmatchedButton();
      showStatus('Unmarking files…');
      const result = await sendToTab({ type: 'unmark-unmatched' });
      if (result.error) return describe(result);
      showStatus(`Unmarked ${plural(result.unmarked, 'file')} that don't match your patterns.`);
      showUndo(result.ownMarked);
      return;
    }

    await savePatterns();
    const result = await sendToTab({ type: 'count-unmatched' });
    if (result.error) return describe(result);
    if (!result.unmatched) {
      showStatus('Every viewed file on this page matches your patterns.');
      return;
    }
    showStatus(`${plural(result.unmatched, 'viewed file')} on this page ${result.unmatched === 1 ? "doesn't" : "don't"} match your saved patterns, including any you marked yourself.`);
    unmatchedButton.dataset.confirm = 'true';
    unmatchedButton.textContent = `Click again to unmark ${plural(result.unmatched, 'file')}`;
    unmatchedConfirmTimer = setTimeout(resetUnmatchedButton, 8000);
  } finally {
    unmatchedButton.disabled = false;
  }
}

patternsField.addEventListener('input', refreshSaveState);
patternsField.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    if (!saveButton.disabled) savePatterns();
  }
});
saveButton.addEventListener('click', savePatterns);
autoField.addEventListener('change', () => chrome.storage.sync.set({ auto: autoField.checked }));
runButton.addEventListener('click', run);
undoButton.addEventListener('click', undo);
unmatchedButton.addEventListener('click', unmarkUnmatched);

(async () => {
  const { patterns, auto } = await chrome.storage.sync.get({ patterns: '', auto: false });
  savedPatterns = patterns;
  patternsField.value = patterns;
  autoField.checked = auto;
  refreshSaveState();
  patternsField.focus();
  const status = await sendToTab({ type: 'status' });
  if (!status.error) showUndo(status.ownMarked);
})();
