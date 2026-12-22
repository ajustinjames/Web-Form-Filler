# Privacy policy

Web Form Filler saves the values of web forms and fills them in again when you ask. This policy covers the browser extension. Last updated: December 22, 2026.

**In short:** what you save stays in your browser. The extension sends nothing to the developer or anyone else, and has no analytics, ads or tracking.

## What is saved, and when

Before the first save or import, the extension explains what it saves and asks you to agree.

| Data | When it is saved |
|------|------------------|
| The values of the form fields on the page | When you click "Save form" or import a set |
| The address (URL) of that page | When you click "Save form" or import a set |
| The set's name, hotkey, and auto-submit setting | When you save, import or edit a set |
| Your filter setting, and the date you agreed to saving | When you choose them |

Form values can be anything you typed, **including passwords, names, addresses, and payment details**. Fields of type "hidden" and file uploads are not saved.

The extension's script runs on every page so that it can respond to hotkeys. It reads form fields only when you click "Save form". To find the sets and hotkeys that belong to a page, the extension compares the page's address with your saved sets inside the browser. It does not record the pages you visit.

## How it is used

Only to show your list of sets, and to fill a form when you click "Restore" or press a hotkey. If you turned on auto-submit for a set, the form is also submitted. Values filled into a page can be read by that website, as if you had typed them.

## How it is stored

Data is kept in the extension's storage in your browser profile, on your device.

- Form values are encrypted with AES-256.
- **The encryption key is stored in the same browser profile.** Anyone who can open or copy your profile can therefore still read the values. Do not save secrets you cannot afford to expose.
- Names, page addresses, hotkeys, and settings are not encrypted.
- Versions before 3.1.0 did not encrypt form values. Their sets are encrypted when you first open the popup after updating. The browser may keep remains of the unencrypted data on disk for some time.
- Exported sets are plain text and not encrypted.

## Sharing

None. Your data is not sent, sold, or shared, and nobody else, including the developer, can access it through the extension. The use of information by Web Form Filler complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## Deleting your data

Data is kept until you delete it. Delete single sets or all sets of a page in the popup. Removing the extension from the browser deletes everything it stored.

## Changes and questions

Changes to this policy are published in this file, with its [history](https://github.com/ajustinjames/Web-Form-Filler/commits/master/PRIVACY.md). For questions, [open an issue](https://github.com/ajustinjames/Web-Form-Filler/issues). Issues are public, so do not include personal data.
