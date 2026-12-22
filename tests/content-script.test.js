import { createRequire } from 'module';
import { createChromeMock } from './helpers/chrome-mock.js';
const require = createRequire(import.meta.url);

// In the browser these come from the scripts the manifest loads first
Object.assign(globalThis, require('../javascripts/form_data.js'));
globalThis.Mousetrap = require('../javascripts/mousetrap.min.js');

const PAGE_URL = location.href;
const KEY_CODES = { 1: 49, 2: 50, k: 75 };

let hotkeys;
let sets;

function installChrome() {
    globalThis.chrome = createChromeMock();
    chrome.storage.onChanged = { addListener: vi.fn() };
    chrome.runtime.sendMessage = vi.fn((message, callback) => {
        callback(message.action === 'gethotkeys' ? hotkeys : sets[message.code] || null);
    });
}

hotkeys = [];
sets = {};
installChrome();
const { bindHotkeys, handleHotkey } = require('../javascripts/content_script.js');
const onMessage = chrome.runtime.onMessage.addListener.mock.calls[0][0];
const onStorageChanged = chrome.storage.onChanged.addListener.mock.calls[0][0];

function send(request) {
    const sendResponse = vi.fn();
    onMessage(request, {}, sendResponse);
    expect(sendResponse).toHaveBeenCalledTimes(1);
    return sendResponse.mock.calls[0][0];
}

function press(key, { trusted = true, altGraph = false, target = document.body, ...modifiers } = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers });
    Object.defineProperty(event, 'which', { value: KEY_CODES[key] });
    // A real key press cannot be made from script; happy-dom lets us pretend
    if (trusted) Object.defineProperty(event, 'isTrusted', { value: true });
    event.getModifierState = (name) => name === 'AltGraph' && altGraph;
    target.dispatchEvent(event);
    return event;
}

function requestedHotkeys() {
    return chrome.runtime.sendMessage.mock.calls
        .map(([message]) => message)
        .filter((message) => message.action === 'hotkey');
}

const field = () => document.querySelector('[name=user]');
const userSet = (extra) => ({ content: '{"user":"ann"}', ...extra });

beforeEach(() => {
    installChrome();
    globalThis.alert = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.body.innerHTML = '<input name="user"><button id="go">Go</button><button class="later">Later</button>';
    hotkeys = ['ctrl+1', 'shift+k'];
    sets = { 'ctrl+1': userSet(), 'shift+k': userSet() };
    bindHotkeys();
});

afterEach(() => vi.restoreAllMocks());

describe('store message', () => {
    it('replies with the serialized form', () => {
        field().value = 'ann';
        expect(send({ action: 'store' })).toEqual({ content: '{"user":"ann"}' });
    });

    it('works on a document without a body', () => {
        const body = document.body;
        body.remove();
        try {
            expect(document.body).toBeNull();
            expect(send({ action: 'store' })).toEqual({ content: '{}' });
        } finally {
            document.documentElement.append(body);
        }
    });

    it('replies with an error when a field cannot be read', () => {
        Object.defineProperty(field(), 'value', { get() { throw new Error('unreadable'); } });
        expect(send({ action: 'store' })).toEqual({ error: true, message: 'unreadable' });
    });
});

describe('fill message', () => {
    it('fills the page, expands parameters and replies with an empty object', () => {
        const setSettings = { content: '{"user":"u{randomNumber:3}"}' };
        expect(send({ action: 'fill', setSettings })).toEqual({});
        expect(field().value).toMatch(/^u\d{3}$/);
    });

    it('fills a set that contains a multi-select', () => {
        document.body.innerHTML += '<select name="tags" multiple><option>a</option><option>b</option></select>';
        const setSettings = { content: '{"tags":["b"],"user":"ann"}' };
        expect(send({ action: 'fill', setSettings })).toEqual({});
        expect(field().value).toBe('ann');
        expect(document.querySelector('[name=tags]').value).toBe('b');
    });

    it('gives same-name fields one shared random value, as before', () => {
        document.body.innerHTML = '<input name="pw"><input name="pw">';
        send({ action: 'fill', setSettings: { content: '{"pw":"{randomAlphanumeric:20}"}' } });
        const [first, second] = [...document.querySelectorAll('input')].map((input) => input.value);
        expect(first).toHaveLength(20);
        expect(second).toBe(first);
    });

    it.each([
        ['is missing', undefined],
        ['has no content', {}],
        ['is not valid JSON', { content: '{oops' }],
        ['holds no object', { content: 'null' }],
    ])('replies with an error when the set %s', (_label, setSettings) => {
        expect(send({ action: 'fill', setSettings })).toEqual({ error: true, message: expect.stringMatching(/.+/) });
    });
});

describe('auto-submit', () => {
    const fillAndSubmit = (submitQuery) => send({ action: 'fill', setSettings: userSet({ autoSubmit: true, submitQuery }) });

    it('clicks the first match after filling', () => {
        const clicked = [];
        document.body.onclick = (event) => clicked.push([event.target.id, field().value]);
        expect(fillAndSubmit('button')).toEqual({});
        document.body.onclick = null;
        expect(clicked).toEqual([['go', 'ann']]);
        expect(alert).not.toHaveBeenCalled();
    });

    it('does not submit unless the set asks for it', () => {
        const onClick = vi.fn();
        document.querySelector('#go').addEventListener('click', onClick);
        send({ action: 'fill', setSettings: userSet({ autoSubmit: false, submitQuery: '#go' }) });
        expect(onClick).not.toHaveBeenCalled();
    });

    it.each([
        ['', 'Invalid submit query selector'],
        ['#nope', 'Submit button query returned no results'],
        ['<button>', expect.stringContaining('Error in submit query')],
        ['##', expect.stringContaining('Error in submit query')],
    ])('alerts about the selector "%s"', (query, message) => {
        fillAndSubmit(query);
        expect(alert).toHaveBeenCalledWith(message);
    });
});

describe('hotkeys', () => {
    it('fills the set bound to a pressed hotkey', () => {
        const event = press('1', { ctrlKey: true });
        expect(requestedHotkeys()).toEqual([{ action: 'hotkey', code: 'ctrl+1', url: PAGE_URL }]);
        expect(field().value).toBe('ann');
        expect(event.defaultPrevented).toBe(true);
    });

    it('ignores key events dispatched by the page', () => {
        const event = press('1', { ctrlKey: true, trusted: false });
        press('1', { ctrlKey: true, trusted: false, target: field() });
        expect(requestedHotkeys()).toEqual([]);
        expect(field().value).toBe('');
        expect(event.defaultPrevented).toBe(false);
    });

    it('fires combos with a modifier while a field has focus', () => {
        press('1', { ctrlKey: true, target: field() });
        expect(field().value).toBe('ann');
    });

    it.each([['@', 'ctrl+1'], ['@', 'alt+1'], ['Dead', 'alt+1']])('types "%s" made with Option in a field despite %s', (typed, combo) => {
        hotkeys = [combo];
        bindHotkeys();
        const pressOption = (target) => {
            const event = new KeyboardEvent('keydown', { key: typed, altKey: true, bubbles: true, cancelable: true });
            Object.defineProperty(event, 'which', { value: KEY_CODES['1'] });
            Object.defineProperty(event, 'isTrusted', { value: true });
            event.getModifierState = () => false;
            target.dispatchEvent(event);
            return event;
        };
        expect(pressOption(field()).defaultPrevented).toBe(false);
        expect(requestedHotkeys()).toEqual([]);
        // Outside a field nothing is typed, so there it is a hotkey
        expect(pressOption(document.body).defaultPrevented).toBe(combo === 'alt+1');
    });

    it.each(['ctrl+1', 'alt+1', 'option+1', 'meta+1', 'command+1', 'ctrl+shift+1', 'mod+1'])('fires %s inside a field', (combo) => {
        hotkeys = [combo];
        bindHotkeys();
        // happy-dom's platform is not a Mac, so mod means ctrl
        press('1', {
            target: field(),
            ctrlKey: /ctrl|mod/.test(combo),
            altKey: /alt|option/.test(combo),
            metaKey: /meta|command/.test(combo),
            shiftKey: /shift/.test(combo),
        });
        expect(requestedHotkeys()).toHaveLength(1);
    });

    it('lets shift-only combos type inside a field but fires them elsewhere', () => {
        const event = press('k', { shiftKey: true, target: field() });
        expect(requestedHotkeys()).toEqual([]);
        expect(event.defaultPrevented).toBe(false);

        press('k', { shiftKey: true });
        expect(requestedHotkeys()).toHaveLength(1);
    });

    it('keeps Mousetrap\'s own opt-in class working for shift-only combos', () => {
        field().className = 'mousetrap';
        press('k', { shiftKey: true, target: field() });
        expect(requestedHotkeys()).toHaveLength(1);
    });

    it('does not mistake AltGr characters for ctrl+alt hotkeys', () => {
        hotkeys = ['ctrl+alt+2'];
        bindHotkeys();
        const event = press('2', { ctrlKey: true, altKey: true, altGraph: true, target: field() });
        expect(requestedHotkeys()).toEqual([]);
        expect(event.defaultPrevented).toBe(false);

        press('2', { ctrlKey: true, altKey: true, target: field() });
        expect(requestedHotkeys()).toHaveLength(1);
    });

    it('only warns when the set is gone', () => {
        sets = {};
        press('1', { ctrlKey: true });
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not found'));
        expect(alert).not.toHaveBeenCalled();
    });

    it('follows changes in local storage only', () => {
        const edited = { 'set_1': { oldValue: { hotkey: 'ctrl+1' }, newValue: { hotkey: 'ctrl+2' } } };
        hotkeys = ['ctrl+2'];
        onStorageChanged(edited, 'sync');
        press('2', { ctrlKey: true });
        expect(requestedHotkeys()).toEqual([]);

        onStorageChanged(edited, 'local');
        press('1', { ctrlKey: true });
        press('2', { ctrlKey: true });
        expect(requestedHotkeys().map((message) => message.code)).toEqual(['ctrl+2']);
    });

    it('unbinds everything when the last hotkey is removed', () => {
        hotkeys = [];
        onStorageChanged({ 'set_1': { oldValue: { hotkey: 'ctrl+1' } } }, 'local');
        press('1', { ctrlKey: true });
        expect(requestedHotkeys()).toEqual([]);
    });

    const set = { name: 'a', url: 'https://a.com', hotkey: 'ctrl+1', content: '{}' };

    it.each([
        ['a hotkey is edited', { 'set_1': { oldValue: set, newValue: { ...set, hotkey: 'ctrl+3' } } }, true],
        ['a set with a hotkey is added', { 'set_1': { newValue: set } }, true],
        ['a set with a hotkey is deleted', { 'set_1': { oldValue: set } }, true],
        ['the URL of a set with a hotkey changes', { 'set_1': { oldValue: set, newValue: { ...set, url: '*' } } }, true],
        ['the filter changes', { filter: { oldValue: 'domain', newValue: 'path' } }, true],
        ['one of several changes matters', { 'set_1': { oldValue: set, newValue: { ...set, name: 'b' } }, 'set_2': { oldValue: set } }, true],
        ['a set is renamed', { 'set_1': { oldValue: set, newValue: { ...set, name: 'b' } } }, false],
        ['a set without a hotkey is added', { 'set_1': { newValue: { ...set, hotkey: '' } } }, false],
    ])('when %s, asks for the hotkeys again only if needed', (_case, changes, expected) => {
        chrome.runtime.sendMessage.mockClear();
        onStorageChanged(changes, 'local');
        expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(expected ? 1 : 0);
    });

    it('keeps the current hotkeys when the background does not answer properly', () => {
        chrome.runtime.sendMessage.mockImplementationOnce((message, callback) => callback(undefined));
        bindHotkeys();
        chrome.runtime.sendMessage.mockImplementationOnce((message, callback) => {
            chrome.runtime.lastError = { message: 'no receiver' };
            callback();
            chrome.runtime.lastError = null;
        });
        bindHotkeys();
        press('1', { ctrlKey: true });
        expect(field().value).toBe('ann');
    });

    it('goes quiet after the extension was reloaded', () => {
        chrome.runtime.sendMessage.mockImplementation(() => { throw new Error('Extension context invalidated.'); });
        expect(() => handleHotkey({ isTrusted: true }, 'ctrl+1')).not.toThrow();
        // The orphaned script no longer swallows the page's keys
        expect(press('1', { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(alert).not.toHaveBeenCalled();
    });
});
