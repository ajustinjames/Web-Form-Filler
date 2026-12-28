import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const { fits, normalizeHotkey, getAllSets, getSetsForCurrentUrl, FILTER_BY_DOMAIN, FILTER_BY_PATH, FILTER_BY_FULL } = require('../javascripts/utils.js');

import { createChromeMock } from './helpers/chrome-mock.js';

describe('fits()', () => {
    it('wildcard * matches any URL', () => {
        expect(fits('https://example.com/page', '*', FILTER_BY_DOMAIN)).toBe(true);
        expect(fits('https://anything.org/path', '*', FILTER_BY_PATH)).toBe(true);
    });

    describe('FILTER_BY_DOMAIN', () => {
        it('matches when hosts are the same', () => {
            expect(fits('https://example.com/page1', 'https://example.com/page2', FILTER_BY_DOMAIN)).toBe(true);
        });

        it('does not match different hosts', () => {
            expect(fits('https://example.com/page', 'https://other.com/page', FILTER_BY_DOMAIN)).toBe(false);
        });

        it('is case-insensitive', () => {
            expect(fits('https://EXAMPLE.COM/page', 'https://example.com/page', FILTER_BY_DOMAIN)).toBe(true);
        });
    });

    describe('FILTER_BY_PATH', () => {
        it('matches same host and path', () => {
            expect(fits('https://example.com/form', 'https://example.com/form', FILTER_BY_PATH)).toBe(true);
        });

        it('does not match different paths', () => {
            expect(fits('https://example.com/form', 'https://example.com/other', FILTER_BY_PATH)).toBe(false);
        });

        it('ignores query string differences', () => {
            expect(fits('https://example.com/form?x=1', 'https://example.com/form?y=2', FILTER_BY_PATH)).toBe(true);
        });
    });

    describe('FILTER_BY_FULL', () => {
        it('matches exact URL', () => {
            expect(fits('https://example.com/form?x=1', 'https://example.com/form?x=1', FILTER_BY_FULL)).toBe(true);
        });

        it('does not match different query strings', () => {
            expect(fits('https://example.com/form?x=1', 'https://example.com/form?x=2', FILTER_BY_FULL)).toBe(false);
        });

        it('does not match different paths', () => {
            expect(fits('https://example.com/a', 'https://example.com/b', FILTER_BY_FULL)).toBe(false);
        });
    });

    it('unknown filter value falls back to domain matching', () => {
        expect(fits('https://example.com', 'https://other.com', 'unknown')).toBe(false);
        expect(fits('https://example.com/a', 'https://example.com/b', 'unknown')).toBe(true);
    });

    // The previous regex parser read "bank.com" as the host of all of these
    it.each([
        'https://evil.com/x@bank.com/',
        'https://evil.com/?q=@bank.com',
        'https://evil.com/#@bank.com',
        'https://bank.com@evil.com/',
        'https://bank.com.evil.com/',
    ])('does not match a bank.com set on %s', (url) => {
        for (const filter of [FILTER_BY_DOMAIN, FILTER_BY_PATH, FILTER_BY_FULL]) {
            expect(fits(url, 'https://bank.com/', filter)).toBe(false);
        }
    });

    it('distinguishes protocols when filtering by path', () => {
        expect(fits('http://example.com/a', 'https://example.com/a', FILTER_BY_PATH)).toBe(false);
    });

    it('accepts stored URLs without a scheme', () => {
        expect(fits('https://example.com/a', 'example.com', FILTER_BY_DOMAIN)).toBe(true);
        expect(fits('http://localhost:3000/a', 'localhost:3000', FILTER_BY_DOMAIN)).toBe(true);
        for (const filter of [FILTER_BY_PATH, FILTER_BY_FULL]) {
            expect(fits('http://localhost:3000/a', 'localhost:3000/a', filter)).toBe(true);
            expect(fits('https://example.com/a', 'example.com/b', filter)).toBe(false);
        }
    });

    it('matches file URLs only against other file URLs', () => {
        expect(fits('file:///home/a.html', 'file:///home/b.html', FILTER_BY_DOMAIN)).toBe(true);
        expect(fits('file:///home/a.html', 'file:///home/b.html', FILTER_BY_PATH)).toBe(false);
        expect(fits('https://example.com/', 'file:///home/a.html', FILTER_BY_DOMAIN)).toBe(false);
    });

    it('never matches an unparseable URL', () => {
        expect(fits('https://example.com', 'http://', FILTER_BY_DOMAIN)).toBe(false);
    });
});

describe('getAllSets()', () => {
    it('returns every set with its key, whatever the key format, and skips other data', () => {
        globalThis.chrome = createChromeMock({
            filter: FILTER_BY_PATH,
            'set_1': { name: 'A', url: 'https://a.com' },
            '123456': { name: 'Old key format', url: 'https://b.com' },
            junk: 'text',
            empty: null,
        });
        const callback = vi.fn();
        getAllSets(callback);
        const [sets, filter] = callback.mock.calls[0];
        expect(sets.map(s => s.key).sort()).toEqual(['123456', 'set_1']);
        expect(filter).toBe(FILTER_BY_PATH);
    });

    it('returns an empty list when storage fails', () => {
        globalThis.chrome = createChromeMock({});
        chrome.storage.local.get = vi.fn((_keys, cb) => {
            chrome.runtime.lastError = { message: 'storage failure' };
            cb(undefined);
            chrome.runtime.lastError = null;
        });
        const callback = vi.fn();
        getAllSets(callback);
        expect(callback).toHaveBeenCalledWith([], FILTER_BY_DOMAIN);
    });
});

describe('normalizeHotkey()', () => {
    it.each([
        ['', ''],
        ['   ', ''],
        ['ctrl+shift+f', 'ctrl+shift+f'],
        ['Ctrl+Shift+F', 'ctrl+shift+f'],
        ['Alt + f', 'alt+f'],
        ['control+f', 'ctrl+f'],
        ['cmd+shift+K', 'command+shift+k'],
        ['opt+l', 'option+l'],
        ['ctrl+F', 'ctrl+f'],
        ['ctrl+ctrl+f', 'ctrl+f'],
        ['ctrl++', 'ctrl+plus'],
        ['ctrl + +', 'ctrl+plus'],
        ['Enter', 'enter'],
        ['Shift+Enter', 'shift+enter'],
        ['g i', 'g i'],
        ['F', 'F'],
        ['?', '?'],
        ['+', '+'],
    ])('normalizes %j to %j', (input, expected) => {
        expect(normalizeHotkey(input)).toEqual({ hotkey: expected });
    });

    it.each([
        ['super+f', /unknown modifier "super"/],
        ['foo+a', /unknown modifier "foo"/],
        ['a+b', /unknown modifier "a"/],
        ['ctrl+', /missing key/],
        ['+a', /invalid hotkey syntax/],
        ['ctrl++a', /invalid hotkey syntax/],
        ['++', /invalid hotkey syntax/],
    ])('rejects %j', (input, pattern) => {
        expect(normalizeHotkey(input).error).toMatch(pattern);
    });
});

describe('getSetsForCurrentUrl()', () => {
    beforeEach(() => {
        globalThis.chrome = createChromeMock({
            filter: FILTER_BY_DOMAIN,
            'set_1': { name: 'Form A', url: 'https://example.com/login', content: '{}' },
            'set_2': { name: 'Form B', url: 'https://other.com/login', content: '{}' },
        });
    });

    it('returns sets matching the current URL by domain', () => new Promise((resolve) => {
        getSetsForCurrentUrl('https://example.com/page', (sets) => {
            expect(sets).toHaveLength(1);
            expect(sets[0].name).toBe('Form A');
            resolve();
        });
    }));

    it('skips the filter key', () => new Promise((resolve) => {
        getSetsForCurrentUrl('https://example.com/page', (sets) => {
            const keys = sets.map(s => s.key);
            expect(keys).not.toContain('filter');
            resolve();
        });
    }));

    it('skips items without a url property', () => {
        globalThis.chrome = createChromeMock({
            filter: FILTER_BY_DOMAIN,
            'set_1': { name: 'No URL', content: '{}' },
        });
        return new Promise((resolve) => {
            getSetsForCurrentUrl('https://example.com', (sets) => {
                expect(sets).toHaveLength(0);
                resolve();
            });
        });
    });

    it('defaults to domain filter when filter key is absent', () => {
        globalThis.chrome = createChromeMock({
            'set_1': { name: 'Form A', url: 'https://example.com/login', content: '{}' },
        });
        return new Promise((resolve) => {
            getSetsForCurrentUrl('https://example.com/other', (sets) => {
                expect(sets).toHaveLength(1);
                resolve();
            });
        });
    });

    it('attaches key property to matched sets', () => new Promise((resolve) => {
        getSetsForCurrentUrl('https://example.com/page', (sets) => {
            expect(sets[0].key).toBe('set_1');
            resolve();
        });
    }));
});
