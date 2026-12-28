import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { createAsyncChromeMock } from './helpers/chrome-mock.js';
const require = createRequire(import.meta.url);

// popup.html loads these first, which makes their functions global
const encryption = require('../javascripts/encryption.js');
Object.assign(globalThis, require('../javascripts/utils.js'), encryption);

const {
    init, refreshSetsList, updateSet, sortBy, findImportProblem, isMatchableUrl, getRandomStorageId,
} = require('../javascripts/popup.js');

const [, popupBody] = readFileSync(require.resolve('../popup.html'), 'utf8').match(/<body>(.*)<\/body>/s);

const PAGE_URL = 'https://example.com/login';

function createSet(changes) {
    return {
        name: 'A', url: PAGE_URL, content: '{"user":"bob"}', hotkey: '', submitQuery: '', autoSubmit: false, ...changes,
    };
}

const twoSets = () => ({
    set_a: createSet({ name: 'A', hotkey: 'ctrl+1' }),
    set_b: createSet({ name: 'B' }),
});

const $ = (selector) => document.querySelector(selector);
const cell = (key, className) => $(`tr[data-key="${key}"] td.${className}`);
const names = () => [...document.querySelectorAll('td.setName')].map((td) => td.textContent);
const isVisible = (selector) => !$(selector).closest('[hidden]');
const errorText = () => (isVisible('#error') ? $('#error').textContent : null);

// Stored sets with their values decrypted, and the filter
const stored = () => decrypted;
let decrypted;

async function readStored() {
    const items = { ...chrome.storageData };
    const key = items.encryptionKey && await encryption.importKey(items.encryptionKey);
    delete items.encryptionKey;
    delete items.consent;
    for (const [id, item] of Object.entries(items)) {
        // A damaged set stays as it is
        if (item.encrypted) items[id] = await encryption.decryptSet(key, item).catch(() => item);
    }
    return items;
}

// Lets all pending storage calls finish. Encryption takes real time, storage fake time.
const realTimeout = globalThis.setTimeout;
async function settle() {
    for (let i = 0; i < 25; i++) {
        await vi.advanceTimersByTimeAsync(8);
        await new Promise((resolve) => realTimeout(resolve, 0));
    }
    decrypted = await readStored();
}

async function click(target) {
    (typeof target === 'string' ? $(target) : target).click();
    await settle();
}

const clickCell = (key, className) => click(cell(key, className).querySelector('button'));

function press(element, key) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    return event;
}

function type(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function openPopup(storageData, tabs = [{ id: 7, url: PAGE_URL }], consent = '2026-01-01') {
    globalThis.chrome = createAsyncChromeMock({ ...storageData, ...(consent && { consent }) });
    chrome.tabs.query = vi.fn((options, cb) => cb(tabs));
    document.body.innerHTML = popupBody;
    init();
    await settle();
}

function respondWith(response, lastError = null) {
    chrome.tabs.sendMessage = vi.fn((tabId, message, cb) => {
        chrome.runtime.lastError = lastError;
        cb(response);
        chrome.runtime.lastError = null;
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('close', vi.fn());
    vi.stubGlobal('confirm', vi.fn(() => true));
    vi.stubGlobal('prompt', vi.fn());
    // happy-dom has no locks
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: vi.fn((_name, callback) => callback()) } });
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('list of sets', () => {
    it('shows the sets of the current page sorted by name', async () => {
        await openPopup({
            filter: 'domain',
            set_1: createSet({ name: 'b' }),
            set_2: createSet({ name: 'A', autoSubmit: true, hotkey: 'ctrl+2' }),
            set_3: createSet({ name: 'other', url: 'https://other.com/' }),
        });
        expect(names()).toEqual(['A', 'b']);
        expect(cell('set_2', 'submit').textContent).toContain('Yes');
        expect(cell('set_2', 'hotkey').textContent).toBe('ctrl+2');
        expect(cell('set_1', 'submit').textContent).toContain('No');
        expect(cell('set_1', 'hotkey').textContent).toBe('none');
        expect(isVisible('#nosets')).toBe(false);
    });

    it('says so when there are no sets', async () => {
        await openPopup({});
        expect(isVisible('#nosets')).toBe(true);
        expect(isVisible('#sets')).toBe(false);
        expect($('#clearall').disabled).toBe(true);
    });

    it('renders HTML in stored values as text', async () => {
        const html = '<img src=x onerror=alert(1)>';
        await openPopup({ set_a: createSet({ name: html, hotkey: html, url: `https://example.com/${html}` }) });
        await click('#viewSets');
        expect(cell('set_a', 'setName').textContent).toBe(html);
        expect(cell('set_a', 'hotkey').textContent).toBe(html);
        expect(cell('set_a', 'url').textContent).toContain(html);
        expect(document.querySelectorAll('#sets img')).toHaveLength(0);
    });

    it('does not duplicate rows when refreshes overlap', async () => {
        await openPopup(twoSets());
        refreshSetsList();
        refreshSetsList();
        await settle();
        expect(names()).toEqual(['A', 'B']);
    });

    it('ignores a slow refresh of the view that has been left', async () => {
        await openPopup({ ...twoSets(), set_c: createSet({ name: 'C', url: 'https://other.com/' }) });

        // The refresh for the page gets its tab, and thus its sets, only after the "all sets" one is done
        chrome.tabs.query = vi.fn((options, cb) => setTimeout(() => cb([{ id: 7, url: PAGE_URL }]), 50));
        refreshSetsList();
        await click('#viewSets');
        expect(names()).toHaveLength(3);
        expect($('#clearall').disabled).toBe(true);
    });

    it.each([
        ['there is no tab', []],
        ['the tab has no URL', [{ id: 7 }]],
        ['the tabs cannot be queried', null],
    ])('opens without sets when %s', async (_name, tabs) => {
        await openPopup(twoSets(), tabs);
        expect(isVisible('#nosets')).toBe(true);

        await click('#store');
        expect(errorText()).toMatch(/cannot be saved/);
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });
});

describe('all sets view', () => {
    const allSets = () => ({ ...twoSets(), set_c: createSet({ name: 'C', url: 'https://other.com/' }) });

    it('toggles between all sets and the sets of the page', async () => {
        await openPopup(allSets());
        expect($('#viewSets').textContent).toBe('View all saved sets');

        await click('#viewSets');
        expect(names()).toHaveLength(3);
        expect($('#viewSets').textContent).toBe('View sets for this page');
        expect($('#clearall').disabled).toBe(true);
        expect(isVisible('th.url')).toBe(true);

        await click('#viewSets');
        expect(names()).toEqual(['A', 'B']);
        expect($('#viewSets').textContent).toBe('View all saved sets');
        expect($('#clearall').disabled).toBe(false);
        expect(isVisible('th.url')).toBe(false);
        expect(cell('set_a', 'url')).toBeNull();
    });

    it('does not restore sets', async () => {
        await openPopup(allSets());
        await click('#viewSets');
        await clickCell('set_a', 'restore');
        await click(cell('set_a', 'restore'));
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('links only web and file URLs', async () => {
        await openPopup({
            set_web: createSet(),
            set_file: createSet({ url: 'file:///tmp/form.html' }),
            set_js: createSet({ url: 'javascript:alert(1)' }),
            set_host: createSet({ url: 'localhost:3000' }),
            set_any: createSet({ url: '*' }),
            set_none: { name: 'no url', content: '{}' },
        });
        await click('#viewSets');

        const link = cell('set_web', 'url').querySelector('a');
        expect(link.getAttribute('href')).toBe(PAGE_URL);
        expect(link.rel).toBe('noopener noreferrer');
        expect(cell('set_file', 'url').querySelector('a')).not.toBeNull();
        for (const key of ['set_js', 'set_host', 'set_any', 'set_none']) {
            expect(cell(key, 'url').querySelector('a')).toBeNull();
        }
        expect(cell('set_js', 'url').textContent).toBe('javascript:alert(1)');
        expect(cell('set_none', 'url').textContent).toBe('');
    });
});

describe('clearing and removing', () => {
    it('clears only the sets shown for this page, in one call', async () => {
        await openPopup({ filter: 'domain', ...twoSets(), set_c: createSet({ url: 'https://other.com/' }) });
        await click('#clearall');
        expect(confirm).toHaveBeenCalledOnce();
        expect(chrome.storage.local.remove).toHaveBeenCalledOnce();
        expect(Object.keys(stored())).toEqual(['filter', 'set_c']);
        expect(isVisible('#nosets')).toBe(true);
    });

    it('keeps the sets when not confirmed', async () => {
        await openPopup(twoSets());
        confirm.mockReturnValue(false);
        await click('#clearall');
        expect(Object.keys(stored())).toEqual(['set_a', 'set_b']);
    });

    it('removes a single set', async () => {
        await openPopup(twoSets());
        await clickCell('set_a', 'remove');
        expect(confirm).toHaveBeenCalledWith('Delete "A"?');
        expect(Object.keys(stored())).toEqual(['set_b']);
        expect(names()).toEqual(['B']);
    });

    it('keeps a single set when not confirmed', async () => {
        await openPopup(twoSets());
        confirm.mockReturnValue(false);
        await clickCell('set_a', 'remove');
        expect(Object.keys(stored())).toEqual(['set_a', 'set_b']);
    });

    it('moves the focus to the next set, then the previous one, then the toolbar', async () => {
        await openPopup({ ...twoSets(), set_c: createSet({ name: 'C' }) });
        const remove = async (key) => {
            cell(key, 'remove').querySelector('button').focus();
            await clickCell(key, 'remove');
        };
        await remove('set_b');
        expect(document.activeElement).toBe(cell('set_c', 'remove').querySelector('button'));
        await remove('set_c');
        expect(document.activeElement).toBe(cell('set_a', 'remove').querySelector('button'));
        await remove('set_a');
        expect(document.activeElement).toBe($('#store'));
    });

    it('reports a failed removal and keeps the row', async () => {
        await openPopup(twoSets());
        chrome.failNext('remove', 'disk problem');
        await clickCell('set_a', 'remove');
        expect(errorText()).toContain('disk problem');
        expect(names()).toEqual(['A', 'B']);
    });
});

describe('saving the form', () => {
    it('stores the form of the page as a new set', async () => {
        vi.setSystemTime(new Date(2026, 0, 5, 9, 7));
        await openPopup({});
        respondWith({ content: '{"user":"bob"}' });
        await click('#store');

        const [key] = Object.keys(stored());
        expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(7, { action: 'store' }, expect.any(Function));
        expect(stored()).toEqual({ [key]: createSet({ name: 'example.com 2026-01-05 09:07' }) });
        expect(names()).toEqual(['example.com 2026-01-05 09:07']);
    });

    it.each([
        ['the content script is missing', undefined, { message: 'Receiving end does not exist.' }, /Cannot access/],
        ['there is no response', null, null, /Cannot access/],
        ['the content script fails', { error: true, message: 'no form' }, null, /no form/],
    ])('shows an error when %s, until a later save succeeds', async (_name, response, lastError, message) => {
        await openPopup({});
        respondWith(response, lastError);
        await click('#store');
        expect(errorText()).toMatch(message);
        expect(stored()).toEqual({});

        respondWith({ content: '{}' });
        await click('#store');
        expect(errorText()).toBeNull();
    });

    it('reports full storage', async () => {
        await openPopup({});
        respondWith({ content: '{}' });
        chrome.failNext('set', 'QUOTA_BYTES quota exceeded');
        await click('#store');
        expect(errorText()).toMatch(/Storage full/);
    });
});

describe('restoring', () => {
    it('sends the set to the page and closes the popup', async () => {
        await openPopup(twoSets());
        respondWith({});
        await clickCell('set_a', 'restore');
        expect(chrome.tabs.sendMessage)
            .toHaveBeenCalledWith(7, { action: 'fill', setSettings: twoSets().set_a }, expect.any(Function));
        expect(close).toHaveBeenCalledOnce();
    });

    it.each([
        ['the page reports an error', { error: true, message: 'bad data' }, null, /bad data/],
        ['the content script is missing', undefined, { message: 'Receiving end does not exist.' }, /Cannot access/],
    ])('stays open with an error when %s', async (_name, response, lastError, message) => {
        await openPopup(twoSets());
        respondWith(response, lastError);
        await clickCell('set_a', 'restore');
        expect(errorText()).toMatch(message);
        expect(close).not.toHaveBeenCalled();
    });
});

describe('hotkey editor', () => {
    it('saves to the set it was last opened for', async () => {
        await openPopup(twoSets());
        await clickCell('set_a', 'hotkey');
        expect($('#txtHotkey').value).toBe('ctrl+1');
        await click('#btnHotkeyCancel');
        expect(isVisible('#hotkeyBlock')).toBe(false);

        await clickCell('set_b', 'hotkey');
        expect($('#txtHotkey').value).toBe('');
        expect($('#hHotkey').textContent).toContain('B');
        $('#txtHotkey').value = ' ctrl+2 ';
        await click('#btnHotkeySave');

        expect(stored().set_a.hotkey).toBe('ctrl+1');
        expect(stored().set_b.hotkey).toBe('ctrl+2');
        expect(cell('set_b', 'hotkey').textContent).toBe('ctrl+2');
        expect(isVisible('#hotkeyBlock')).toBe(false);
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('saves on Enter', async () => {
        await openPopup(twoSets());
        await clickCell('set_a', 'hotkey');
        $('#txtHotkey').value = 'alt+x';
        press($('#txtHotkey'), 'Enter');
        await settle();
        expect(cell('set_a', 'hotkey').textContent).toBe('alt+x');
        expect(document.activeElement).toBe(cell('set_a', 'hotkey').querySelector('button'));
    });

    it('normalizes uppercase, spaced and aliased hotkeys', async () => {
        await openPopup(twoSets());
        await clickCell('set_a', 'hotkey');
        $('#txtHotkey').value = ' Control + Shift + F ';
        await click('#btnHotkeySave');
        expect(stored().set_a.hotkey).toBe('ctrl+shift+f');
        expect(cell('set_a', 'hotkey').textContent).toBe('ctrl+shift+f');
    });

    it('rejects unknown modifiers and keeps the editor open', async () => {
        await openPopup(twoSets());
        await clickCell('set_a', 'hotkey');
        $('#txtHotkey').value = 'super+f';
        await click('#btnHotkeySave');
        expect(errorText()).toMatch(/unknown modifier "super"/i);
        expect(isVisible('#hotkeyBlock')).toBe(true);
        expect(stored().set_a.hotkey).toBe('ctrl+1');
    });
});

describe('auto-submit', () => {
    it('saves the selector together with the flag', async () => {
        await openPopup(twoSets());
        prompt.mockReturnValue('#go');
        await clickCell('set_a', 'submit');
        expect(prompt).toHaveBeenCalledWith(expect.stringContaining('CSS selector'), 'input[type=submit], button[type=submit]');
        expect(stored().set_a).toEqual({ ...twoSets().set_a, submitQuery: '#go', autoSubmit: true });
        expect(cell('set_a', 'submit').textContent).toContain('Yes');
    });

    it('is turned off without asking and keeps the selector for the next time', async () => {
        await openPopup({ set_a: createSet({ submitQuery: '#go', autoSubmit: true }) });
        await clickCell('set_a', 'submit');
        expect(prompt).not.toHaveBeenCalled();
        expect(stored().set_a.autoSubmit).toBe(false);
        expect(cell('set_a', 'submit').textContent).toContain('No');

        await clickCell('set_a', 'submit');
        expect(prompt).toHaveBeenCalledWith(expect.any(String), '#go');
    });

    it('changes nothing when the prompt is cancelled', async () => {
        await openPopup(twoSets());
        prompt.mockReturnValue(null);
        await clickCell('set_a', 'submit');
        expect(stored()).toEqual(twoSets());
        expect(errorText()).toBeNull();
    });

    it('rejects an invalid selector', async () => {
        await openPopup(twoSets());
        prompt.mockReturnValue('input[');
        await clickCell('set_a', 'submit');
        expect(errorText()).toContain('input[');
        expect(stored()).toEqual(twoSets());
    });
});

describe('name editor', () => {
    async function editName(key) {
        await clickCell(key, 'setName');
        return cell(key, 'setName').querySelector('input');
    }

    it('saves while typing, without waiting', async () => {
        await openPopup(twoSets());
        const input = await editName('set_a');
        expect(input.value).toBe('A');
        type(input, 'N');
        type(input, 'Ne');
        type(input, 'New');
        await vi.advanceTimersByTimeAsync(20); // just the time that the three writes take
        expect(chrome.storageData.set_a.name).toBe('New');
        expect(cell('set_a', 'setName').querySelector('input')).toBe(input);
    });

    it.each([
        ['Enter', (input) => press(input, 'Enter')],
        ['blur', (input) => input.blur()],
    ])('saves on %s and returns to text', async (_name, commit) => {
        await openPopup(twoSets());
        const input = await editName('set_a');
        input.value = 'New';
        commit(input);
        await settle();
        expect(stored().set_a.name).toBe('New');
        expect(cell('set_a', 'setName').textContent).toBe('New');
        expect(cell('set_a', 'setName').querySelector('input')).toBeNull();
    });

    it('restores the original name on Escape', async () => {
        await openPopup(twoSets());
        const input = await editName('set_a');
        type(input, 'New');
        await settle();
        expect(press(input, 'Escape').defaultPrevented).toBe(true); // or Chrome closes the popup
        await settle();
        expect(stored()).toEqual(twoSets());
        expect(cell('set_a', 'setName').textContent).toBe('A');
    });

    it('does not save an empty name, nor what was left of it while deleting', async () => {
        await openPopup({ set_a: createSet({ name: 'Bank' }) });
        const input = await editName('set_a');
        type(input, 'B');
        type(input, ' ');
        await settle();
        expect(stored().set_a.name).toBe('Bank');
        input.blur();
        await settle();
        expect(stored().set_a.name).toBe('Bank');
        expect(cell('set_a', 'setName').textContent).toBe('Bank');
    });

    it('shows the stored name again when saving fails', async () => {
        await openPopup(twoSets());
        const input = await editName('set_a');
        chrome.failNext('set', 'disk problem');
        input.value = 'New';
        press(input, 'Enter');
        await settle();
        expect(errorText()).toContain('disk problem');
        expect(names()).toEqual(['A', 'B']);
    });
});

describe('updateSet()', () => {
    it('merges overlapping updates of the same set', async () => {
        await openPopup(twoSets());
        updateSet('set_a', { name: 'New' });
        updateSet('set_a', { hotkey: 'alt+n' });
        updateSet('set_a', { submitQuery: '#go', autoSubmit: true });
        await settle();
        expect(stored().set_a)
            .toEqual(createSet({ name: 'New', hotkey: 'alt+n', submitQuery: '#go', autoSubmit: true }));
    });

    it('carries on after a failed update', async () => {
        await openPopup(twoSets());
        chrome.failNext('set', 'disk problem');
        updateSet('set_a', { name: 'lost' });
        updateSet('set_a', { hotkey: 'alt+n' });
        await settle();
        expect(stored().set_a).toEqual(createSet({ name: 'A', hotkey: 'alt+n' }));
    });

    it('does not bring back a deleted set', async () => {
        await openPopup(twoSets());
        delete chrome.storageData.set_a;
        updateSet('set_a', { name: 'New' });
        await settle();
        expect(Object.keys(stored())).toEqual(['set_b']);
        expect(errorText()).toMatch(/no longer exists/);
        expect(names()).toEqual(['B']);
    });
});

describe('export and import', () => {
    async function importText(text) {
        await click('#import');
        $('#txtImportFormJson').value = text;
        await click('#btnImportSave');
    }

    it('imports what was exported', async () => {
        await openPopup(twoSets());
        await clickCell('set_a', 'export');
        expect(isVisible('#exportBlock')).toBe(true);
        const json = $('#txtFormJson').value;
        expect(JSON.parse(json)).toEqual(twoSets().set_a);

        await importText(`\n  ${json}\n`);
        expect(isVisible('#importBlock')).toBe(false);
        expect(names()).toEqual(['A', 'A', 'B']);
        const [newKey] = Object.keys(stored()).filter((key) => !(key in twoSets()));
        expect(stored()[newKey]).toEqual(twoSets().set_a);
    });

    it('explains what is wrong and keeps the text, until an import succeeds', async () => {
        await openPopup({});
        await importText('{oops');
        expect(errorText()).toMatch(/not valid JSON/);

        $('#txtImportFormJson').value = JSON.stringify(createSet({ content: 'oops' }));
        await click('#btnImportSave');
        expect(errorText()).toMatch(/"content"/);
        expect(isVisible('#importBlock')).toBe(true);
        expect(stored()).toEqual({});

        $('#txtImportFormJson').value = JSON.stringify(createSet());
        await click('#btnImportSave');
        expect(errorText()).toBeNull();
        expect(names()).toEqual(['A']);
    });

    it('keeps the text when storage fails', async () => {
        await openPopup({});
        chrome.failNext('set', 'QUOTA_BYTES quota exceeded');
        await importText(JSON.stringify(createSet()));
        expect(errorText()).toMatch(/Storage full/);
        expect(isVisible('#importBlock')).toBe(true);
        expect($('#txtImportFormJson').value).not.toBe('');
    });

    it('normalizes the hotkey of an imported set', async () => {
        await openPopup({});
        await importText(JSON.stringify(createSet({ hotkey: 'Control + Shift + K' })));
        const [imported] = Object.values(stored());
        expect(imported.hotkey).toBe('ctrl+shift+k');
    });
});

describe('menu', () => {
    it('closes on an outside click and on Escape', async () => {
        await openPopup({});
        expect(isVisible('#menu')).toBe(false);

        await click('#menuToggle');
        expect(isVisible('#menu')).toBe(true);
        expect($('#menuToggle').getAttribute('aria-expanded')).toBe('true');
        await click(document.body);
        expect(isVisible('#menu')).toBe(false);

        await click('#menuToggle');
        expect(press(document.body, 'Escape').defaultPrevented).toBe(true); // or Chrome closes the popup
        expect(isVisible('#menu')).toBe(false);
        expect(press(document.body, 'Escape').defaultPrevented).toBe(false);
    });

    it('changes the filter', async () => {
        await openPopup({ set_a: createSet(), set_b: createSet({ name: 'B', url: 'https://example.com/other' }) });
        const checked = () => [...document.querySelectorAll('a.filter')]
            .filter((link) => link.querySelector('.icon-ok')).map((link) => link.id);
        expect(checked()).toEqual(['domain']);
        expect(names()).toEqual(['A', 'B']);

        await click('#path');
        expect(stored().filter).toBe('path');
        expect(checked()).toEqual(['path']);
        expect(names()).toEqual(['A']);
    });

    it('opens links without access to the popup', async () => {
        await openPopup({});
        for (const link of document.querySelectorAll('a[target=_blank]')) {
            expect(link.rel).toBe('noopener noreferrer');
        }
    });
});

describe('sortBy()', () => {
    it('ignores case and puts missing values first', () => {
        const items = [{ name: 'c' }, { name: 'B' }, {}, { name: 'a' }];
        expect(items.sort(sortBy('name')).map((item) => item.name)).toEqual([undefined, 'a', 'B', 'c']);
    });
});

describe('findImportProblem()', () => {
    const contentProblem = '"content" is not valid form data';

    it.each([
        ['only the required fields', { name: 'A', url: PAGE_URL, content: '{}' }],
        ['all fields', createSet({ hotkey: 'ctrl+1', submitQuery: '#go', autoSubmit: true })],
        ['every kind of field value', createSet({
            content: JSON.stringify({ text: 'a', none: null, list: ['a', null, ['b', 'c']], empty: [] }),
        })],
    ])('accepts %s', (_name, set) => {
        expect(findImportProblem(set)).toBeNull();
    });

    it.each([[null], [[]], ['text'], [1]])('rejects %j', (value) => {
        expect(findImportProblem(value)).toMatch(/one exported set/);
    });

    it.each([
        [{ name: undefined }, '"name" must be a string'],
        [{ content: 123 }, '"content" must be a string'],
        [{ hotkey: 42 }, '"hotkey" must be a string'],
        [{ autoSubmit: 'yes' }, '"autoSubmit" must be a boolean'],
        [{ extra: 'x' }, 'unknown field "extra"'],
        [{ url: 'javascript:alert(1)' }, '"url" must be a web address, a file URL or *'],
        [{ hotkey: 'super+f' }, '"hotkey" is not valid (unknown modifier "super")'],
        [{ content: 'not json' }, contentProblem],
        [{ content: 'null' }, contentProblem],
        [{ content: '["a"]' }, contentProblem],
        [{ content: '{"a":1}' }, contentProblem],
        [{ content: '{"a":{"b":"c"}}' }, contentProblem],
        [{ content: '{"a":[1]}' }, contentProblem],
        [{ content: '{"a":[[null]]}' }, contentProblem],
    ])('rejects a set with %j', (changes, problem) => {
        expect(findImportProblem(createSet(changes))).toBe(problem);
    });

    it('rejects a set without content', () => {
        expect(findImportProblem({ name: 'A', url: PAGE_URL })).toBe('"content" is missing');
    });
});

describe('isMatchableUrl()', () => {
    it.each([
        '*', 'https://example.com/a?b=c', 'http://localhost:3000', 'file:///tmp/form.html',
        'example.com', 'example.com/login', 'localhost:3000', 'example.com/?next=https://other.com',
    ])('accepts %s', (url) => {
        expect(isMatchableUrl(url)).toBe(true);
    });

    it.each([
        '', ' ', '/login', 'two words', 'javascript:alert(1)', 'javascript://example.com/%0aalert(1)',
        'data:text/html,x', 'chrome://extensions', 'ftp://example.com', 'mailto:bob@example.com',
    ])('rejects "%s"', (url) => {
        expect(isMatchableUrl(url)).toBe(false);
    });
});

describe('getRandomStorageId()', () => {
    it('returns unique keys that start with set_', () => {
        const ids = Array.from({ length: 20 }, getRandomStorageId);
        expect(new Set(ids).size).toBe(20);
        for (const id of ids) expect(id).toMatch(/^set_/);
    });
});

describe('consent', () => {
    beforeEach(async () => {
        await openPopup({}, undefined, null);
        respondWith({ content: '{"user":"bob"}' });
        await click('#store');
    });

    it('is asked for before the page is read or anything is stored', async () => {
        expect(isVisible('#consentBlock')).toBe(true);
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
        expect(chrome.storageData).toEqual({});

        await click('#btnConsentCancel');
        expect(chrome.storageData).toEqual({});
    });

    it('continues saving once given, and is not asked for again', async () => {
        await click('#btnConsent');
        await click('#store');
        expect(isVisible('#consentBlock')).toBe(false);
        expect(names()).toHaveLength(2);
    });

    it('is needed for an import as well, and cancelling keeps the pasted JSON', async () => {
        const json = JSON.stringify(createSet());
        await click('#btnConsentCancel');
        await click('#import');
        $('#txtImportFormJson').value = json;
        await click('#btnImportSave');
        expect(isVisible('#consentBlock')).toBe(true);
        expect(chrome.storageData).toEqual({});

        await click('#btnConsentCancel');
        expect(isVisible('#importBlock')).toBe(true);
        expect($('#txtImportFormJson').value).toBe(json);

        await click('#btnImportSave');
        await click('#btnConsent');
        expect(names()).toEqual(['A']);
    });
});

const SECRET = 'hunter2-secret';
const secretSet = (changes) => createSet({ content: JSON.stringify({ pw: SECRET }), ...changes });
const rawStorage = () => JSON.stringify(chrome.storageData);

describe('encryption', () => {
    it('encrypts the sets of earlier versions and keeps everything else', async () => {
        const old = { set_a: secretSet({ hotkey: 'ctrl+1' }), 12345: secretSet({ name: 'B' }) };
        await openPopup({ filter: 'path', ...old });
        expect(rawStorage()).not.toContain(SECRET);
        expect(chrome.storageData.set_a).not.toHaveProperty('content');
        expect(stored()).toEqual({ filter: 'path', ...old });
    });

    it('leaves the old sets alone when they cannot be written', async () => {
        const old = { set_a: secretSet(), encryptionKey: encryption.createKeyText() };
        globalThis.chrome = createAsyncChromeMock(old);
        document.body.innerHTML = popupBody;
        chrome.failNext('set', 'quota exceeded');
        init();
        await settle();
        expect(chrome.storageData).toEqual(old);
        expect(errorText()).toContain('Storage full');
    });

    it('uses the key that another popup made in the meantime', async () => {
        await openPopup({});
        const other = encryption.createKeyText();
        navigator.locks.request.mockImplementationOnce((_name, callback) => {
            chrome.storageData.encryptionKey = other;
            return callback();
        });
        respondWith({ content: '{"user":"bob"}' });
        await click('#store');
        expect(chrome.storageData.encryptionKey).toBe(other);
        expect(Object.values(stored())[0].content).toBe('{"user":"bob"}');
    });

    it('does not encrypt a rename or hotkey change again', async () => {
        await openPopup(twoSets());
        const before = chrome.storageData.set_a.encrypted;
        await clickCell('set_a', 'setName');
        type($('.txtSetName'), 'Renamed');
        await settle();
        expect(chrome.storageData.set_a.encrypted).toEqual(before);
        expect(stored().set_a).toEqual({ ...twoSets().set_a, name: 'Renamed' });
    });

    it('stores new sets encrypted, each with its own IV', async () => {
        await openPopup({});
        respondWith({ content: JSON.stringify({ pw: SECRET }) });
        await click('#store');
        await click('#store');
        expect(rawStorage()).not.toContain(SECRET);
        const [first, second] = Object.values(chrome.storageData).filter((item) => item.encrypted);
        expect(first.encrypted.iv).not.toBe(second.encrypted.iv);
        expect(first.encrypted.data).not.toBe(second.encrypted.data);
    });

    it('encrypts one old set at a time so hitting quota partway preserves earlier progress', async () => {
        const old = {
            set_a: secretSet({ name: 'A' }),
            set_b: secretSet({ name: 'B' }),
            encryptionKey: encryption.createKeyText(),
        };
        globalThis.chrome = createAsyncChromeMock(old);
        const realSet = chrome.storage.local.set;
        let writes = 0;
        chrome.storage.local.set = vi.fn((items, cb) => {
            if (++writes === 2) {
                chrome.runtime.lastError = { message: 'QUOTA_BYTES quota exceeded' };
                cb();
                chrome.runtime.lastError = null;
                return;
            }
            realSet(items, cb);
        });
        document.body.innerHTML = popupBody;
        init();
        await settle();
        expect(chrome.storageData.set_a).toHaveProperty('encrypted');
        expect(chrome.storageData.set_b).toHaveProperty('content');
        expect(errorText()).toContain('Storage full');
    });

    it('reports a missing encryption key instead of creating a new one', async () => {
        await openPopup(twoSets());
        delete chrome.storageData.encryptionKey;
        respondWith({});
        await clickCell('set_a', 'restore');
        expect(errorText()).toContain('encryption key is missing');
        expect(chrome.storageData.encryptionKey).toBeUndefined();
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });

    it('reports a damaged set instead of filling it', async () => {
        await openPopup(twoSets());
        chrome.storageData.set_a.encrypted.data = chrome.storageData.set_b.encrypted.data;
        respondWith({});
        await clickCell('set_a', 'restore');
        expect(errorText()).toContain('damaged');
        expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    });
});
