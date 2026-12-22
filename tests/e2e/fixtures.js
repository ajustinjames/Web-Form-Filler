/* global importKey, decryptSet, isSet -- in the service worker */
// Loads the real unpacked extension into a fresh Chromium profile for each test.
//   CHROMIUM_PATH   browser to use instead of Playwright's own Chromium.
//                   Branded Google Chrome ignores --load-extension and will not work.
//   EXTENSION_PATH  extension directory to test instead of this repository
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, expect, test as base } from '@playwright/test';
import { startServer } from './server.js';

const EXTENSION_PATH = resolve(process.env.EXTENSION_PATH || fileURLToPath(new URL('../..', import.meta.url)));

export const test = base.extend({
    server: [async ({}, use) => {
        const server = await startServer();
        await use(server);
        await server.close();
    }, { scope: 'worker' }],

    // Collects what must fail a test: uncaught errors in any page (popup included)
    // and errors in the service worker.
    errors: async ({}, use) => {
        await use([]);
    },

    context: async ({ errors, deviceScaleFactor }, use) => {
        const profile = await mkdtemp(join(tmpdir(), 'wff-e2e-'));
        const context = await chromium.launchPersistentContext(profile, {
            ...(process.env.CHROMIUM_PATH
                ? { executablePath: process.env.CHROMIUM_PATH }
                : { channel: 'chromium' }),
            deviceScaleFactor,
            args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
        });
        context.on('weberror', (webError) => errors.push(`page: ${webError.error().message}`));
        context.on('console', (message) => {
            // Covers the popup, the content scripts and the service worker
            if (message.type() === 'error') {
                errors.push(`${message.worker() ? 'service worker' : 'console'}: ${message.text()}`);
            }
        });

        try {
            await use(context);
        } finally {
            await context.close();
            await rm(profile, { recursive: true, force: true });
        }
    },

    worker: async ({ context, errors }, use) => {
        const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 5_000 });
        // Uncaught errors are not console messages, so record them inside the worker
        await worker.evaluate(() => {
            globalThis.uncaught = [];
            self.addEventListener('error', (event) => globalThis.uncaught.push(String(event.message)));
            self.addEventListener('unhandledrejection', (event) => globalThis.uncaught.push(String(event.reason)));
        });

        await use(worker);

        const uncaught = await worker.evaluate(() => globalThis.uncaught);
        errors.push(...uncaught.map((message) => `service worker: ${message}`));
        expect(errors, 'errors logged during the test').toEqual([]);
    },

    ext: async ({ context, worker }, use) => {
        await use(new Extension(context, worker));
    },
});

export { expect };

// A set as the popup stores it
export function makeSet(url, fields, extra = {}) {
    return { name: 'set', url, hotkey: '', submitQuery: '', autoSubmit: false, content: JSON.stringify(fields), ...extra };
}

class Extension {
    constructor(context, worker) {
        this.context = context;
        this.worker = worker;
        this.id = new URL(worker.url()).host;
    }

    // Sets are seeded unencrypted, as earlier versions stored them; the popup encrypts them
    seed(items) {
        return this.worker.evaluate((data) => chrome.storage.local.set(data), { consent: '2026-01-01', ...items });
    }

    storage() {
        return this.worker.evaluate(() => chrome.storage.local.get(null));
    }

    // Stored sets only, decrypted
    sets() {
        return this.worker.evaluate(async () => {
            const items = await chrome.storage.local.get(null);
            const key = items.encryptionKey && await importKey(items.encryptionKey);
            return Promise.all(Object.entries(items).filter(([id, item]) => isSet(id, item))
                .map(([, set]) => (set.encrypted ? decryptSet(key, set) : set)));
        });
    }

    // Opens a page and remembers its tab id for the popup.
    async openTarget(url) {
        const tabIds = () => this.worker.evaluate(async () => (await chrome.tabs.query({})).map((tab) => tab.id));
        const before = await tabIds();
        const page = await this.context.newPage();
        await page.goto(url);
        // Without the "tabs" permission tab.url is not readable, so find the new tab by id
        const added = (await tabIds()).filter((id) => !before.includes(id));
        expect(added).toHaveLength(1);
        return { page, tabId: added[0] };
    }

    // Playwright cannot click the toolbar button, so popup.html is opened in a tab. There the
    // "active tab" would be the popup itself. This replaces only that one query so that it
    // returns the target tab, with the url that activeTab would reveal in a real popup.
    // Everything else, including chrome.tabs.sendMessage, is the real API.
    async openPopup(target) {
        const popup = await this.context.newPage();
        await popup.addInitScript((tab) => {
            const query = chrome.tabs.query.bind(chrome.tabs);
            chrome.tabs.query = (info, callback) => {
                if (info.active && info.currentWindow) {
                    callback([tab]);
                } else {
                    query(info, callback);
                }
            };
        }, { id: target.tabId, url: target.page.url() });
        await popup.goto(`chrome-extension://${this.id}/popup.html`);
        return popup;
    }

    // A successful restore closes the popup, so wait for that
    async restore(popup, name) {
        const closed = popup.waitForEvent('close');
        await row(popup, name).getByRole('button', { name: 'Restore' }).click();
        await closed;
    }
}

export function row(popup, name) {
    return popup.locator('#sets tbody tr').filter({
        has: popup.getByRole('button', { name: `Rename ${name}`, exact: true }),
    });
}

// A content script binds its hotkeys asynchronously, so press until it takes effect.
export async function pressUntilFilled(page, hotkey, locator, value) {
    await expect(async () => {
        await page.keyboard.press(hotkey);
        await expect(locator).toHaveValue(value, { timeout: 250 });
    }).toPass({ timeout: 5_000 });
}
