/**
 * Creates a mock chrome API object for use in tests.
 * @param {Object} storageData - Initial storage contents
 */
export function createChromeMock(storageData = {}) {
    const storage = { ...storageData };

    return {
        storage: {
            local: {
                get: vi.fn((keys, cb) => {
                    if (!cb) return Promise.resolve({ [keys]: storage[keys] });
                    if (keys === null || keys === undefined) {
                        cb({ ...storage });
                    } else if (typeof keys === 'string') {
                        cb({ [keys]: storage[keys] });
                    } else if (Array.isArray(keys)) {
                        const result = {};
                        for (const k of keys) result[k] = storage[k];
                        cb(result);
                    } else {
                        cb({ ...storage });
                    }
                }),
                set: vi.fn((items, cb) => {
                    Object.assign(storage, items);
                    if (cb) cb();
                }),
                remove: vi.fn((keys, cb) => {
                    const toRemove = Array.isArray(keys) ? keys : [keys];
                    for (const k of toRemove) delete storage[k];
                    if (cb) cb();
                }),
            },
        },
        tabs: {
            query: vi.fn((opts, cb) => cb([{ id: 1, url: 'https://example.com' }])),
            sendMessage: vi.fn((tabId, msg, cb) => { if (cb) cb({}); }),
        },
        runtime: {
            onMessage: { addListener: vi.fn() },
            sendMessage: vi.fn((msg, cb) => { if (cb) cb({}); }),
            lastError: null,
        },
    };
}

/**
 * Like createChromeMock(), but storage behaves as in the browser: it answers
 * asynchronously, copies values, and writes take longer than reads, so code
 * that does not wait for a write sees the old data.
 * chrome.storageData holds the current contents. After failNext('set', message),
 * the next call of that storage method reports the message as runtime.lastError.
 * @param {Object} storageData - Initial storage contents
 */
export function createAsyncChromeMock(storageData = {}) {
    const chrome = createChromeMock();
    const failures = {};
    chrome.storageData = structuredClone(storageData);

    function answer(method, delay, cb, action) {
        setTimeout(() => {
            const message = failures[method];
            delete failures[method];
            if (message) {
                chrome.runtime.lastError = { message };
                if (cb) cb();
                chrome.runtime.lastError = null;
            } else {
                const result = action();
                if (cb) cb(result);
            }
        }, delay);
    }

    chrome.failNext = (method, message) => { failures[method] = message; };
    chrome.storage.local.get = vi.fn((keys, cb) => answer('get', 1, cb, () => {
        const wanted = keys === null ? Object.keys(chrome.storageData) : [keys].flat();
        const found = wanted.filter((key) => key in chrome.storageData);
        return structuredClone(Object.fromEntries(found.map((key) => [key, chrome.storageData[key]])));
    }));
    chrome.storage.local.set = vi.fn((items, cb) => {
        const copy = structuredClone(items);
        answer('set', 5, cb, () => { Object.assign(chrome.storageData, copy); });
    });
    chrome.storage.local.remove = vi.fn((keys, cb) => answer('remove', 5, cb, () => {
        for (const key of [keys].flat()) delete chrome.storageData[key];
    }));
    return chrome;
}
