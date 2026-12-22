import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { createChromeMock } from './helpers/chrome-mock.js';

// background.js gets these from utils.js via importScripts
const { getSetsForCurrentUrl, FILTER_BY_DOMAIN } = require('../javascripts/utils.js');
globalThis.getSetsForCurrentUrl = getSetsForCurrentUrl;
globalThis.FILTER_BY_DOMAIN = FILTER_BY_DOMAIN;

const { getHotkeys, handleMessage } = require('../javascripts/background.js');

describe('getHotkeys()', () => {
    beforeEach(() => {
        globalThis.chrome = createChromeMock({
            filter: FILTER_BY_DOMAIN,
            'set_1': { name: 'Form A', url: 'https://example.com', content: '{}', hotkey: 'ctrl+1' },
            'set_2': { name: 'Form B', url: 'https://example.com', content: '{}', hotkey: 'ctrl+2' },
            'set_3': { name: 'Form C', url: 'https://example.com', content: '{}' },
        });
    });

    it('returns hotkey strings from matching sets', () => new Promise((resolve) => {
        getHotkeys('https://example.com', (hotkeys) => {
            expect(hotkeys).toContain('ctrl+1');
            expect(hotkeys).toContain('ctrl+2');
            resolve();
        });
    }));

    it('skips sets without hotkeys', () => new Promise((resolve) => {
        getHotkeys('https://example.com', (hotkeys) => {
            expect(hotkeys).toHaveLength(2);
            resolve();
        });
    }));

    it('returns empty array when no sets match', () => new Promise((resolve) => {
        getHotkeys('https://no-match.com', (hotkeys) => {
            expect(hotkeys).toEqual([]);
            resolve();
        });
    }));

    it('returns empty array when matching sets have no hotkeys', () => {
        globalThis.chrome = createChromeMock({
            filter: FILTER_BY_DOMAIN,
            'set_1': { name: 'Form A', url: 'https://example.com', content: '{}' },
        });
        return new Promise((resolve) => {
            getHotkeys('https://example.com', (hotkeys) => {
                expect(hotkeys).toEqual([]);
                resolve();
            });
        });
    });
});

describe('handleMessage()', () => {
    beforeEach(() => {
        globalThis.chrome = createChromeMock({
            'set_1': { name: 'Bank', url: 'https://bank.com/login', content: '{"pw":"secret"}', hotkey: 'ctrl+1' },
        });
    });

    it('replies with the set bound to the pressed hotkey', () => {
        const sendResponse = vi.fn();
        const isAsync = handleMessage({ action: 'hotkey', code: 'ctrl+1', url: 'https://bank.com/' }, {}, sendResponse);
        expect(isAsync).toBe(true);
        expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bank', key: 'set_1' }));
    });

    it('replies with the hotkeys of the page and keeps the channel open for it', () => {
        const sendResponse = vi.fn();
        // Chrome drops an asynchronous reply unless the listener returned true
        expect(handleMessage({ action: 'gethotkeys', url: 'https://bank.com/' }, {}, sendResponse)).toBe(true);
        expect(sendResponse).toHaveBeenCalledWith(['ctrl+1']);
    });

    it('replies with null for an unknown hotkey', () => {
        const sendResponse = vi.fn();
        handleMessage({ action: 'hotkey', code: 'ctrl+9', url: 'https://bank.com/' }, {}, sendResponse);
        expect(sendResponse).toHaveBeenCalledWith(null);
    });

    it('does not hand a set to a page that only mentions the saved host in its URL', () => {
        const sendResponse = vi.fn();
        handleMessage({ action: 'hotkey', code: 'ctrl+1', url: 'https://evil.com/?q=@bank.com' }, {}, sendResponse);
        expect(sendResponse).toHaveBeenCalledWith(null);
    });

    it('ignores unknown actions', () => {
        const sendResponse = vi.fn();
        expect(handleMessage({ action: 'nope' }, {}, sendResponse)).toBe(false);
        expect(sendResponse).not.toHaveBeenCalled();
    });
});
