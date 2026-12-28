import { createRequire } from 'module';
const require = createRequire(import.meta.url);
import { createChromeMock } from './helpers/chrome-mock.js';

// background.js gets these from utils.js via importScripts
const utils = require('../javascripts/utils.js');
const { FILTER_BY_DOMAIN } = utils;
const encryption = require('../javascripts/encryption.js');
Object.assign(globalThis, utils, encryption);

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

    it('normalizes legacy hotkeys and skips invalid ones', () => {
        globalThis.chrome = createChromeMock({
            filter: FILTER_BY_DOMAIN,
            'set_1': { name: 'A', url: 'https://example.com', content: '{}', hotkey: 'Ctrl+Shift+F' },
            'set_2': { name: 'B', url: 'https://example.com', content: '{}', hotkey: 'control+2' },
            'set_3': { name: 'C', url: 'https://example.com', content: '{}', hotkey: 'super+x' },
        });
        return new Promise((resolve) => {
            getHotkeys('https://example.com', (hotkeys) => {
                expect(hotkeys).toEqual(['ctrl+shift+f', 'ctrl+2']);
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

    const reply = (request) => new Promise((resolve) => { handleMessage(request, {}, resolve); });

    describe('with an encrypted set', () => {
        const set = { name: 'Bank', url: 'https://bank.com/', content: '{"pw":"secret"}', hotkey: 'ctrl+1' };
        const request = { action: 'hotkey', code: 'ctrl+1', url: 'https://bank.com/' };
        const encryptionKey = encryption.createKeyText();
        let set_1;

        beforeEach(async () => {
            set_1 = await encryption.encryptSet(await encryption.importKey(encryptionKey), set);
        });

        it('decrypts it for the page', async () => {
            globalThis.chrome = createChromeMock({ encryptionKey, set_1 });
            expect(await reply(request)).toEqual({ ...set, key: 'set_1' });
        });

        it.each([
            ['another key', { encryptionKey: encryption.createKeyText() }],
            ['no key', {}],
        ])('replies with null when there is %s', async (_label, items) => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            globalThis.chrome = createChromeMock({ ...items, set_1 });
            expect(await reply(request)).toBeNull();
            expect(warn).toHaveBeenCalled();
            warn.mockRestore();
        });
    });

    it('replies with the set bound to the pressed hotkey', async () => {
        const sendResponse = vi.fn();
        const isAsync = handleMessage({ action: 'hotkey', code: 'ctrl+1', url: 'https://bank.com/' }, {}, sendResponse);
        expect(isAsync).toBe(true);
        await vi.waitFor(() => expect(sendResponse).toHaveBeenCalled());
        expect(sendResponse).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bank', key: 'set_1' }));
    });

    it('replies with the hotkeys of the page and keeps the channel open for it', () => {
        const sendResponse = vi.fn();
        // Chrome drops an asynchronous reply unless the listener returned true
        expect(handleMessage({ action: 'gethotkeys', url: 'https://bank.com/' }, {}, sendResponse)).toBe(true);
        expect(sendResponse).toHaveBeenCalledWith(['ctrl+1']);
    });

    it('replies with null for an unknown hotkey', async () => {
        expect(await reply({ action: 'hotkey', code: 'ctrl+9', url: 'https://bank.com/' })).toBeNull();
    });

    it('does not hand a set to a page that only mentions the saved host in its URL', async () => {
        expect(await reply({ action: 'hotkey', code: 'ctrl+1', url: 'https://evil.com/?q=@bank.com' })).toBeNull();
    });

    it('matches legacy unnormalized hotkeys', async () => {
        globalThis.chrome = createChromeMock({
            'set_1': { name: 'Bank', url: 'https://bank.com/login', content: '{"pw":"secret"}', hotkey: 'Control+Shift+Y' },
        });
        expect(await reply({ action: 'hotkey', code: 'ctrl+shift+y', url: 'https://bank.com/' }))
            .toEqual(expect.objectContaining({ name: 'Bank', key: 'set_1' }));
    });

    it('ignores unknown actions', () => {
        const sendResponse = vi.fn();
        expect(handleMessage({ action: 'nope' }, {}, sendResponse)).toBe(false);
        expect(sendResponse).not.toHaveBeenCalled();
    });
});
