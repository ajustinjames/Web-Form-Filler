if (typeof importScripts !== 'undefined') importScripts('utils.js', 'encryption.js');

function getHotkeys(url, callback) {
    getSetsForCurrentUrl(url, function (sets) {
        callback(sets
            .map(function (set) { return normalizeHotkey(set.hotkey).hotkey; })
            .filter(Boolean));
    });
}

function getSetByHotkey(url, hotkey, callback) {
    getSetsForCurrentUrl(url, function (sets) {
        callback(sets.find(function (set) {
            return normalizeHotkey(set.hotkey).hotkey === hotkey;
        }) || null);
    });
}

async function decryptForPage(set) {
    if (!set || !set.encrypted) {
        return set;
    }

    var keyText = (await chrome.storage.local.get(ENCRYPTION_KEY))[ENCRYPTION_KEY];
    return decryptSet(await importKey(keyText), set);
}

function replyToHotkey(request, sendResponse) {
    getSetByHotkey(request.url, request.code, function (set) {
        decryptForPage(set).then(sendResponse, function (error) {
            console.warn('Web Form Filler: could not decrypt a set: ' + error.message);
            sendResponse(null);
        });
    });
}

// Returns true when sendResponse will be called asynchronously.
function handleMessage(request, sender, sendResponse) {
    switch (request.action) {
        case 'gethotkeys':
            getHotkeys(request.url, sendResponse);
            return true;

        case 'hotkey':
            replyToHotkey(request, sendResponse);
            return true;

        default:
            return false;
    }
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
    chrome.runtime.onMessage.addListener(handleMessage);
}

if (typeof module !== 'undefined') module.exports = { getHotkeys, getSetByHotkey, handleMessage };
