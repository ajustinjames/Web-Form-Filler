# Web Form Filler

A Chrome extension (Manifest V3) that saves the values in a web form and fills them in again later.

![The popup filling in a customer form](store/1-fill-forms.png)

## Features

- Save several named sets of form values per site
- Restore a set from the popup or with a keyboard shortcut
- Optionally submit the form after filling it
- Generate random values at fill time
- Match sets by domain, path or full URL
- Import and export sets as JSON
- Works on `http`, `https` and local `file` pages
- Light and dark mode

Requires Chrome 102 or later.

## Installation

### From the Chrome Web Store

[Install Web Form Filler](https://chromewebstore.google.com/detail/web-form-filler/dfdgiaheknfpnhlldejnfkeefjcplonp). Chrome updates it automatically and keeps your sets.

### From a release

1. Download `web-form-filler-<version>.zip` from the [latest release](https://github.com/ajustinjames/Web-Form-Filler/releases/latest) and unzip it into a folder you will keep
2. Open `chrome://extensions`
3. Enable "Developer mode" (top right)
4. Click "Load unpacked" and select the unzipped folder

Use 3.1.0 or later. The 3.0.0 and 2.0.1 zips cannot be installed.

### From source

Clone this repository, then follow steps 2 to 4 above, selecting the repository folder. There is no build step. After changing the code, click the reload icon on `chrome://extensions` and reload any open pages.

To use the extension on local files, open its details on `chrome://extensions` and enable "Allow access to file URLs".

### Upgrading an unpacked install

Chrome identifies an unpacked extension by its folder, and saved sets belong to that identity. To keep your sets, **replace the files in the folder you loaded before** and click the reload icon on `chrome://extensions`, then reload open pages. Loading a different folder adds a second copy without your sets, and removing the old copy deletes them.

Export important sets before you upgrade. From 3.1.0 on, saved values are encrypted, so earlier versions cannot restore them. To go back, export your sets first.

## Usage

**Save.** Fill in a form, open the popup and click "Save form". The new set is named after the site and time. Hidden fields, buttons and file inputs are not saved. Password fields are saved (see [Privacy](#privacy)). Before the first save, the extension explains what it stores and asks you to agree.

**Restore.** Click the restore icon next to a set. Disabled and readonly fields are left as they are.

**Rename.** Click the set's name, type the new one and press Enter.

**Hotkeys.** Click the set's hotkey cell and enter a combination such as `ctrl+shift+f`. Hotkeys that use Ctrl, Alt/Option or Meta/Command also work while the cursor is in a form field. Plain and Shift-only hotkeys do not, so that typing works. On a Mac, Option combinations that type a character, such as `option+l`, work only outside fields; use Ctrl or Command instead. Chrome or the operating system may claim some combinations first.

**Auto-submit.** Turn on the set's "Auto-submit" option and enter a CSS selector for the button to click after filling, for example `input[type=submit]` or `#login-button`. The first match is clicked.

**Filters.** The gear menu controls which sets are offered on a page:

| Filter | A set matches when |
|--------|--------------------|
| Domain (default) | the host name is the same |
| Path | the protocol, host name and path are the same |
| Full URL | the whole URL is the same |

Matching ignores letter case. "View all saved sets" in the same menu shows every set; choose it again to go back.

**Import and export.** Export shows a set as JSON that you can copy or keep. To import, click "Import", paste the JSON and save. Exported JSON contains the saved values in plain text.

**Random values.** A saved value may contain these parameters, which are expanded each time the set is restored. `min` and `max` are lengths in characters. `max` is optional; without it the length is `min`.

| Parameter | Produces |
|-----------|----------|
| `{randomNumber:min:max}` | digits |
| `{randomAlpha:min:max}` | letters |
| `{randomAlphanumeric:min:max}` | letters and digits |

For example, `user{randomNumber:4}@example.com` gives an address with four random digits. To add a parameter, export a set, edit the value in the JSON and import it, or type the parameter into the form before saving.

## Permissions

- `activeTab`: read the current tab's URL and talk to it when you use the popup
- `storage`: keep your sets and filter setting
- Content scripts on all `http`, `https` and `file` pages: needed to fill forms and listen for hotkeys. Chrome describes this as access to your data on all websites. `file` pages also need "Allow access to file URLs".

## Privacy

- What you save stays in your browser. Nothing is sent to any server, and there is no analytics or tracking.
- Saved values, **including passwords**, are encrypted, but the key is stored in the same browser profile. Anyone who can open or copy the profile can still read them. Do not save secrets you cannot afford to expose.
- Names, page URLs and hotkeys are not encrypted, and neither are exported sets.

See the [privacy policy](PRIVACY.md) for details.

## Development

Requires Node.js and npm. `npm run package` also needs the `zip` and `unzip` commands.

```sh
npm ci
npm run lint
npm test              # unit tests (npm run test:watch to watch)
npx playwright install chromium
npm run test:e2e      # end-to-end tests in Chromium
npm run screenshots   # Chrome Web Store pictures, written to store/
npm run vendor        # copy updated styles and fonts from node_modules to vendor/
npm run package       # dist/web-form-filler-<version>.zip
```

| Path | Contents |
|------|----------|
| `popup.html`, `popup.css`, `javascripts/popup.js` | Popup |
| `javascripts/content_script.js`, `javascripts/form_data.js` | Saving, filling and hotkeys on the page |
| `javascripts/background.js` | Service worker |
| `javascripts/utils.js` | URL matching |
| `javascripts/encryption.js` | Encryption of saved values |
| `vendor/` | Hardline design tokens and fonts, copied by `scripts/vendor.js` |
| `store/` | Generated Chrome Web Store pictures |
| `scripts/release.js` | Versioning and packaging |
| `tests/` | Unit and end-to-end tests |

## Releases

A release is made automatically when a pull request is merged into `master`. The pull request must have exactly one of the labels `major`, `minor` or `patch`. The workflow runs lint and tests, applies the label to the highest existing `vX.Y.Z` tag, builds the zip with that version in its manifest, and publishes the GitHub release and tag.

The `version` in the repository's `manifest.json` only affects unpacked installs. Update it and [CHANGELOG.md](CHANGELOG.md) in the pull request.

## Credits

Forked from [abzubarev/web-developer-form-filler-ext](https://github.com/abzubarev/web-developer-form-filler-ext)

## License

See [LICENSE.md](LICENSE.md) for details.

## Design

- Styles use the [Hardline](https://github.com/ajustinjames/ajj-design) design tokens (MIT)
- Fonts: [Inter](https://rsms.me/inter/) and [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (SIL Open Font License 1.1)

## Font Awesome
The "pen-to-square" icon is from Font Awesome Free 6.5.1 by @fontawesome
- License: https://fontawesome.com/license/free (Icons: CC BY 4.0)
- Copyright: Font Awesome Free 6.5.1 by @fontawesome - https://fontawesome.com
