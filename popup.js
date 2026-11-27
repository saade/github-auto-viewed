const patternsField = document.getElementById('patterns');
const autoField = document.getElementById('auto');
const runButton = document.getElementById('run');
const statusBox = document.getElementById('status');

let saveTimer;

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

async function save() {
  clearTimeout(saveTimer);
  await chrome.storage.sync.set({ patterns: patternsField.value, auto: autoField.checked });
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

async function run() {
  runButton.disabled = true;
  showStatus('Marking files…');
  try {
    await save();
    if (!GlobMatcher.compile(patternsField.value).length) {
      showStatus('Add at least one valid pattern first.', { error: true });
      return;
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    describe(await chrome.tabs.sendMessage(tab.id, { type: 'mark' }));
  } catch {
    describe({ error: 'not-pull-request' });
  } finally {
    runButton.disabled = false;
  }
}

patternsField.addEventListener('input', () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
});
autoField.addEventListener('change', save);
runButton.addEventListener('click', run);
window.addEventListener('pagehide', save);

(async () => {
  const { patterns, auto } = await chrome.storage.sync.get({ patterns: '', auto: false });
  patternsField.value = patterns;
  autoField.checked = auto;
  patternsField.focus();
})();
