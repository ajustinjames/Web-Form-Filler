# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A Chrome extension (Manifest V3) that saves and restores web form data. Users can capture form field values, store multiple named sets per domain, and replay them via the popup UI or keyboard shortcuts.

## Development

No build process: source files load directly as an unpacked Chrome extension. npm is used only for dev tooling (ESLint, Vitest, Playwright) and `scripts/release.js`.

**To test changes:**
1. Open `chrome://extensions`
2. Enable Developer Mode
3. Load unpacked → select this directory
4. Click the refresh icon after any JS/HTML changes, and reload open pages

```sh
npm run lint
npm test            # Vitest; npm run test:watch to watch
npm run test:e2e    # Playwright, needs: npx playwright install chromium
npm run screenshots # Chrome Web Store pictures from the real popup, written to store/
npm run vendor      # refresh vendor/ after updating the token or font packages
npm run package     # dist/web-form-filler-<version>.zip
```

## Architecture

**Message-passing model:** The popup and content script communicate via `chrome.tabs.sendMessage`.

| File | Role |
|------|------|
| `popup.html`, `popup.css`, `javascripts/popup.js` | UI: saved sets, import/export, hotkey config |
| `javascripts/content_script.js` | Injected into pages: handles store/fill messages, hotkeys, auto-submit |
| `javascripts/form_data.js` | `serializeForm`, `fillFields`, `replaceParameters`; vanilla DOM, no jQuery |
| `javascripts/background.js` | Service worker: returns hotkeys and matching sets |
| `javascripts/utils.js` | URL matching by domain/path/full URL, using `URL`; shared by popup and service worker |
| `javascripts/encryption.js` | AES-GCM encryption of set values; shared by popup and service worker |
| `scripts/release.js` | Version calculation and release zip |

**Storage schema:** All data lives in `chrome.storage.local`.
- Form sets: keyed as `set_[timestamp]_[random]`, value is `{ name, url, hotkey, submitQuery, autoSubmit, encrypted }`, where `encrypted` is `{ iv, data }`. Decrypted, it is `content`: a JSON string of field key (id, else name) to value. Sets from before 3.1.0 have a plain `content`; the popup encrypts them when it opens
- Encryption key: key `encryptionKey`, base64. Never replace it: existing sets become unreadable
- Consent: key `consent`, the date the user agreed to saving; required before a save or import
- Filter mode: key `filter`, values `"domain"` | `"path"` | `"full"`; unknown values behave as `"domain"`

**Save flow:** popup → `'store'` message → content script calls `serializeForm` → popup encrypts and stores the set

**Restore flow:** popup `'fill'` message, or hotkey → background lookup → `decryptSet` → `replaceParameters` → `fillFields` → optional auto-submit

**Hotkeys:** content scripts rebind on `chrome.storage.onChanged` and ignore untrusted (script-generated) key events.

**Parameter substitution:** `{randomNumber:min:max}`, `{randomAlpha:min:max}`, `{randomAlphanumeric:min:max}` (lengths, `max` optional) are expanded at fill time. Other braces are left alone.

## Testing

- **Unit:** Vitest with happy-dom, in `tests/*.test.js`
- **End-to-end:** Playwright loading the real extension in Chromium, in `tests/e2e/`. `CHROMIUM_PATH` selects another Chromium (branded Chrome ignores `--load-extension`); `EXTENSION_PATH` tests another copy of the extension.
- **Size limit:** packaging fails if the content scripts exceed 30 KB, because they load on every page
- **Chrome API mocking:** `tests/helpers/chrome-mock.js`; use `createChromeMock(storageData)` to pre-populate storage
- **How exports work:** Source files append `if (typeof module !== 'undefined') module.exports = {...}`. This is inert in the browser but lets Vitest import functions via `createRequire`. `javascripts/package.json` declares `"type": "commonjs"` so Node treats those files as CJS; it is not shipped.

## Design

The popup uses native elements styled by `popup.css` on top of the Hardline design tokens (`@ajustinjames/hardline-tokens`). Tokens and fonts are copied to `vendor/` because there is no build step; `tests/vendor.test.js` fails when the copies are out of date.

After changing the popup's look, run `npm run screenshots` and commit `store/`. `tests/store/store.spec.js` finds elements by id and button name, so keep those stable; `tests/store/frame.html` is the frame around the popup. The listing text is in `store/LISTING.md`; the store takes its summary from `description` in `manifest.json` (132 characters at most). The run also fails if the popup exceeds Chrome's 800x600 limit or a picture is cut off.

## Releases

`.github/workflows/release.yml` runs when a PR merges into `master`. The version is the highest `vX.Y.Z` tag bumped by the PR's `major`/`minor`/`patch` label, and is written only into the packaged manifest. `manifest.json` in the repo is only for unpacked installs. The tag is created with the GitHub release, after packaging succeeds. Note changes in `CHANGELOG.md`.

The zip contains `manifest.json`, `popup.html`, `popup.css`, `javascripts/*.js`, `images/` and `vendor/`. A new kind of extension file must be added to `collectExtensionFiles` in `scripts/release.js`.

## Privacy

`PRIVACY.md`, the consent text in `popup.html`, the README's Privacy section and `store/LISTING.md` must all match what the code stores and does. Update them together.

## Permissions

`activeTab` and `storage`, plus content scripts on http/https/file pages: intentionally minimal. Do not add broad host permissions.
