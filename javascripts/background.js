if (typeof importScripts !== 'undefined') importScripts('utils.js');

function getHotkeys(url, callback) {
    getSetsForCurrentUrl(url, function (sets) {
        callback(sets
            .map(function (set) { return set.hotkey; })
            .filter(Boolean));
    });
}

function getSetByHotkey(url, hotkey, callback) {
    getSetsForCurrentUrl(url, function (sets) {
        callback(sets.find(function (set) { return set.hotkey === hotkey; }) || null);
    });
}

// Returns true when sendResponse will be called asynchronously.
function handleMessage(request, sender, sendResponse) {
    switch (request.action) {
        case 'gethotkeys':
            getHotkeys(request.url, sendResponse);
            return true;

        case 'hotkey':
            getSetByHotkey(request.url, request.code, sendResponse);
            return true;

        default:
            return false;
    }
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
    chrome.runtime.onMessage.addListener(handleMessage);
}

if (typeof module !== 'undefined') module.exports = { getHotkeys, getSetByHotkey, handleMessage };
