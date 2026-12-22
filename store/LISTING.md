# Chrome Web Store listing

Text for the [listing](https://chromewebstore.google.com/detail/web-form-filler/dfdgiaheknfpnhlldejnfkeefjcplonp), to paste into the developer dashboard. A GitHub release does not update the store: upload the release zip there too.

**Summary:** taken from `description` in `manifest.json`.

**Pictures:** the five 1280x800 files in this folder in numbered order, and `promo-tile-440x280.png` as the small promo tile. Regenerate them with `npm run screenshots`.

## Description

Web Form Filler saves what you typed into a web form and fills it in again later. It is useful for testing, repeated data entry and any form you complete often.

FEATURES
• Save several named sets of values per site
• Restore a set from the popup or with your own hotkey
• Optionally click the submit button after filling
• Match sets by domain, path or full URL
• Generate random digits, letters or both each time a set is restored
• Import and export sets as JSON
• Light and dark mode

HOW TO USE IT
1. Fill in a form, open the popup and click "Save form".
2. Next time, click "Restore" beside the set.

Hidden fields and file uploads are not saved. Disabled and read-only fields are not changed. Browser pages such as chrome:// are not supported.

PRIVACY
Sets are stored in your browser profile. The extension does not send them to any server and has no analytics. Saved values, including passwords, are NOT encrypted: anyone with access to your browser profile can read them, and exported JSON is plain text. Do not save secrets you cannot afford to expose.

Open source: https://github.com/ajustinjames/Web-Form-Filler
A fork of Web Developer Form Filler.

## Privacy tab

**Single purpose:** Save the values of web form fields and fill them in again when the user asks.

**activeTab:** Reads the current tab's URL when the user opens the popup, to list matching sets, and sends the save or fill command to that tab.

**storage:** Stores the user's saved sets, their hotkeys and the filter setting locally.

**Content scripts on all sites:** Users choose which forms to save, and these can be on any site. The script reads fields only when the user clicks "Save form", and fills them only when the user clicks "Restore" or presses a hotkey. It must be present on the page to detect hotkeys. It sends nothing to a server.

**Remote code:** No.

**Data types handled (stored locally only):** personally identifiable information, authentication information, financial and payment information, website content.

**Privacy policy URL:** https://github.com/ajustinjames/Web-Form-Filler/blob/master/README.md#privacy
