# GitHub Auto Viewed

A Chrome extension that marks pull request files as viewed when their paths match wildcard patterns, so you can skip straight to the files that need review.

Add `*Test.php`, open a pull request's **Files changed** tab, and every test file is checked off.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this folder.

You need to be signed in to GitHub, because GitHub only shows the **Viewed** checkbox to signed-in users.

## Usage

Click the extension icon and enter your patterns, one per line. They save as you type and sync across your Chrome profiles.

- **Mark matching files now** marks every matching file on the open pull request and lists what it marked.
- **Mark automatically when a pull request's files load** marks matching files as the page loads them, including files that load later on large pull requests. If you uncheck a file yourself, it stays unchecked for that pull request.

The extension only marks files as viewed. It never unmarks them.

## Patterns

| Syntax | Meaning |
| --- | --- |
| `*` | Any characters except `/` |
| `**` | Any characters, across folders |
| `?` | One character except `/` |
| `{a,b}` | Either `a` or `b` |
| `# ...` | Comment, ignored |

A pattern without a `/` matches the file name in any folder. A pattern with a `/` matches the full path from the repository root. A trailing `/` matches everything in that folder.

| Pattern | Matches | Doesn't match |
| --- | --- | --- |
| `*Test.php` | `tests/Unit/UserTest.php` | `src/Tester.php` |
| `tests/` | `tests/Feature/Api/EntryTest.php` | `src/tests/helper.php` |
| `src/**/*.php` | `src/a.php`, `src/x/y/a.php` | `lib/a.php` |
| `*.{lock,snap}` | `composer.lock`, `ui/__snapshots__/a.snap` | `package.json` |
| `/composer.lock` | `composer.lock` | `packages/x/composer.lock` |

Matching is case-sensitive, like Git paths.

## How it works

The extension runs on `github.com` pages and only acts on a pull request's **Files changed** tab. GitHub gives every file in a diff an anchor of `diff-` followed by the SHA-256 of its path. The extension reads each file's path from the page and checks it against that hash before marking it. This works on both GitHub diff views, and the extension never marks a file it read the wrong path for.

## Permissions

- `storage`: saves your patterns and the automatic setting.
- Access to `github.com`: finds files on pull request pages and clicks their **Viewed** checkbox.

Nothing is sent anywhere. The extension makes no network requests of its own.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension manifest (Manifest V3) |
| `glob.js` | Wildcard pattern matcher, shared by the popup and content script |
| `content.js` | Finds matching files on the page and marks them as viewed |
| `popup.html`, `popup.css`, `popup.js` | Settings and the **Mark matching files now** button |
