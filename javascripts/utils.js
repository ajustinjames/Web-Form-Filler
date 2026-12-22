// Shared by the popup (script tag) and the service worker (importScripts).

var FILTER_BY_DOMAIN = 'domain';
var FILTER_BY_PATH = 'path';
var FILTER_BY_FULL = 'full';

var FILTER_KEY = 'filter';

// Uses the browser's own URL parser: matching decides which pages may receive
// saved data, so it must never disagree with the browser about a page's host.
function parseUrl(value, defaultProtocol) {
    // Hand-written sets may omit the scheme ("example.com/login", "localhost:3000"): any will do
    var hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);

    try {
        return new URL(hasScheme ? value : defaultProtocol + '//' + value);
    } catch (_e) {
        return null;
    }
}

function sameHost(a, b) {
    // file:// URLs have no host, so only match them against each other
    return a.hostname === b.hostname && (a.hostname !== '' || a.protocol === b.protocol);
}

function fits(current, storage, filterValue) {
    if (storage === '*') {
        return true;
    }

    var currentUrl = parseUrl(current.toLowerCase(), 'https:');
    var storedUrl = currentUrl && parseUrl(storage.toLowerCase(), currentUrl.protocol);

    if (!storedUrl) {
        return false;
    }

    switch (filterValue) {
        case FILTER_BY_PATH:
            return currentUrl.protocol === storedUrl.protocol &&
                sameHost(currentUrl, storedUrl) &&
                currentUrl.pathname === storedUrl.pathname;

        case FILTER_BY_FULL:
            return currentUrl.href === storedUrl.href;

        default:
            // Unknown filter values fall back to the default filter, not to "match everything"
            return sameHost(currentUrl, storedUrl);
    }
}

function isSet(key, value) {
    // Keys are not checked for a prefix: early versions did not use one
    return key !== FILTER_KEY && typeof value === 'object' && value !== null;
}

function getAllSets(callback) {
    chrome.storage.local.get(null, function (items) {
        var sets = Object.keys(items)
            .filter(function (key) { return isSet(key, items[key]); })
            .map(function (key) { return Object.assign({}, items[key], { key: key }); });

        callback(sets, items[FILTER_KEY] || FILTER_BY_DOMAIN);
    });
}

function getSetsForCurrentUrl(url, callback) {
    getAllSets(function (sets, filterValue) {
        callback(sets.filter(function (set) {
            return typeof set.url === 'string' && set.url !== '' && fits(url, set.url, filterValue);
        }));
    });
}

if (typeof module !== 'undefined') module.exports = { fits, isSet, getAllSets, getSetsForCurrentUrl, FILTER_BY_DOMAIN, FILTER_BY_PATH, FILTER_BY_FULL, FILTER_KEY };
