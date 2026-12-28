var DEFAULT_SUBMIT_QUERY = 'input[type=submit], button[type=submit]';
var LINK_PROTOCOLS = ['http:', 'https:', 'file:'];

var CONSENT_KEY = 'consent';

// Key of the set whose hotkey is being edited
var editedKey = null;

// What to continue with after the user agreed, or restore if cancelled
var afterConsent = null;
var onConsentCancel = null;

var latestRefresh = 0;

// Tail of the queue of storage operations, see queueStorage()
var lastOperation = Promise.resolve();

function byId(id) {
    return document.getElementById(id);
}

/* Messages and blocks */

function showError(message) {
    byId('error').textContent = message;
    byId('error').hidden = false;
}

function hideError() {
    byId('error').hidden = true;
}

function hideBlocks() {
    document.querySelectorAll('.block').forEach(function (block) { block.hidden = true; });
}

// Shows one of the hotkey, export and import blocks with the given text ready to be replaced.
function openBlock(blockId, inputId, value) {
    hideError();
    hideBlocks();
    byId(blockId).hidden = false;
    byId(inputId).value = value;
    byId(inputId).focus();
    byId(inputId).select();
}

function setMenuOpen(isOpen) {
    byId('menu').hidden = !isOpen;
    byId('menuToggle').setAttribute('aria-expanded', String(isOpen));
}

/* Storage */

function callStorage(method, argument) {
    return new Promise(function (resolve, reject) {
        chrome.storage.local[method](argument, function (result) {
            var error = chrome.runtime.lastError;

            if (error) {
                reject(new Error(error.message));
            } else {
                resolve(result);
            }
        });
    });
}

// Runs storage operations strictly one after another, so that overlapping
// read-modify-write updates cannot overwrite each other.
// The callback only runs on success; failures are shown to the user.
function queueStorage(operation, callback) {
    var result = lastOperation.then(operation);

    lastOperation = result.catch(function () {});
    result.then(function (value) {
        hideError();
        if (callback) callback(value);
    }, function (error) {
        showError(/quota/i.test(error.message)
            ? 'Storage full. Delete some sets and try again.'
            : 'Storage error: ' + error.message);
        refreshSetsList();
    });
}

async function readSet(key) {
    var items = await callStorage('get', key);

    if (!items[key]) {
        throw new Error('this set no longer exists');
    }
    return items[key];
}

function getSet(key, callback) {
    queueStorage(function () { return readSet(key); }, callback);
}

function updateSet(key, changes, callback) {
    queueStorage(async function () {
        var set = await readSet(key);
        await callStorage('set', { [key]: Object.assign({}, set, changes) });
    }, callback);
}

// Resolves to the set with its values decrypted
function getDecryptedSet(key, callback) {
    queueStorage(async function () {
        var set = await readSet(key);
        if (!set.encrypted) return set;

        var keyText = await readKeyText();
        if (!keyText) {
            throw new Error('encryption key is missing; "' + set.name + '" cannot be decrypted');
        }
        return decryptSet(await importKey(keyText), set);
    }, callback);
}

function addSet(key, set, callback) {
    queueStorage(async function () {
        await callStorage('set', { [key]: await encryptSet(await getKey(), set) });
    }, callback);
}

function removeSets(keys, callback) {
    queueStorage(function () { return callStorage('remove', keys); }, callback);
}

function getRandomStorageId() {
    return 'set_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
}

/* Encryption */

async function readKeyText() {
    return (await callStorage('get', ENCRYPTION_KEY))[ENCRYPTION_KEY];
}

async function getKey() {
    var keyText = await readKeyText();

    if (!keyText) {
        // Only one popup may do this: a second key would make the sets of the first unreadable
        keyText = await navigator.locks.request(ENCRYPTION_KEY, async function () {
            var existing = await readKeyText();
            if (existing) return existing;

            var created = createKeyText();
            await callStorage('set', { [ENCRYPTION_KEY]: created });
            return created;
        });
    }
    return importKey(keyText);
}

// Returns the encrypted set after checking that it can be read again,
// because it is about to replace the only copy.
async function encryptAndCheck(key, set) {
    var encrypted = await encryptSet(key, set);

    if ((await decryptSet(key, encrypted)).content !== set.content) {
        throw new Error('encryption failed, nothing was changed');
    }
    return encrypted;
}

// Sets saved before version 3.1 are not encrypted
function encryptOldSets() {
    queueStorage(async function () {
        var old = Object.entries(await callStorage('get', null)).filter(function ([key, item]) {
            return isSet(key, item) && typeof item.content === 'string';
        });
        if (!old.length) return;

        var key = await getKey();
        for (var [id, set] of old) {
            await callStorage('set', { [id]: await encryptAndCheck(key, set) });
        }
    });
}

// Nothing is saved before the user has agreed to it.
function withConsent(callback, onCancel) {
    queueStorage(function () { return callStorage('get', CONSENT_KEY); }, function (items) {
        if (items[CONSENT_KEY]) {
            callback();
            return;
        }
        afterConsent = callback;
        onConsentCancel = onCancel || null;
        hideBlocks();
        byId('consentBlock').hidden = false;
        byId('btnConsent').focus();
    });
}

function giveConsent() {
    var next = afterConsent;
    afterConsent = null;
    onConsentCancel = null;
    hideBlocks();
    queueStorage(function () {
        return callStorage('set', { [CONSENT_KEY]: new Date().toISOString() });
    }, function () { if (next) next(); });
}

function cancelConsent() {
    var onCancel = onConsentCancel;
    afterConsent = null;
    onConsentCancel = null;
    hideBlocks();
    if (onCancel) onCancel();
}

/* Current page */

// The tab is undefined when there is none
function getActiveTab(callback) {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
        callback(tabs && tabs[0]);
    });
}

// The callback only runs if the page handled the message; failures are shown to the user.
function sendToPage(message, callback) {
    getActiveTab(function (tab) {
        if (!tab || !tab.url) {
            showError('Forms on this page cannot be saved or restored.');
            return;
        }

        chrome.tabs.sendMessage(tab.id, message, function (response) {
            if (chrome.runtime.lastError || !response) {
                showError('Cannot access this page. Reload it and try again. Browser pages are not supported.');
            } else if (response.error) {
                showError('Error: ' + (response.message || 'unknown problem on the page'));
            } else {
                callback(response, tab);
            }
        });
    });
}

/* List of sets */

function sortBy(property) {
    return function (a, b) {
        return String(a[property] || '').localeCompare(String(b[property] || ''));
    };
}

function isShowingAll() {
    return byId('sets').classList.contains('allsets');
}

function refreshSetsList() {
    var refresh = ++latestRefresh;

    function render(sets) {
        // Skip if another refresh, possibly for the other view, has been started since
        if (refresh === latestRefresh) renderSets(sets);
    }

    if (isShowingAll()) {
        getAllSets(render);
        return;
    }

    getActiveTab(function (tab) {
        if (tab && tab.url) {
            getSetsForCurrentUrl(tab.url, render);
        } else {
            render([]);
        }
    });
}

function getRows() {
    return Array.from(document.querySelectorAll('#sets tbody tr'));
}

function focusCell(row, className) {
    var button = row && row.querySelector('td.' + className + ' button:not(:disabled)');
    (button || byId('store')).focus();
}

function findRow(key) {
    return getRows().find(function (row) { return row.dataset.key === key; });
}

function renderSets(sets) {
    var showAll = isShowingAll();
    var table = byId('sets');
    var focusedCell = document.activeElement.closest('#sets td');
    var focusedIndex = focusedCell ? getRows().indexOf(focusedCell.parentElement) : -1;

    sets.sort(sortBy(showAll ? 'url' : 'name'));
    table.querySelector('tbody').replaceChildren(...sets.map(function (set) {
        return createRow(set, showAll);
    }));
    table.querySelector('th.url').hidden = !showAll;
    table.hidden = !sets.length;

    byId('nosets').textContent = showAll ? 'No saved sets' : 'No saved sets for this URL (check filter)';
    byId('nosets').hidden = sets.length > 0;
    byId('clearall').disabled = showAll || !sets.length;
    byId('viewSets').textContent = showAll ? 'View sets for this page' : 'View all saved sets';

    // The focused button was replaced. Stay on it, or on the next row if its set was deleted.
    if (focusedCell) {
        var rows = getRows();
        focusCell(
            findRow(focusedCell.parentElement.dataset.key) || rows[Math.min(focusedIndex, rows.length - 1)],
            focusedCell.classList[0]
        );
    }
}

function createButton(label, icon, text) {
    var button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);

    if (icon) {
        var i = document.createElement('i');
        i.className = icon;
        button.append(i, ' ');
    }
    if (text) {
        var span = document.createElement('span');
        span.textContent = text;
        button.append(span);
    }
    return button;
}

function createNameButton(name) {
    return createButton('Rename ' + name, null, name || '(no name)');
}

function createCell(className, content) {
    var cell = document.createElement('td');
    cell.className = className;
    cell.append(content);
    return cell;
}

function createRow(set, showAll) {
    var row = document.createElement('tr');
    var submit = set.autoSubmit ? 'Yes' : 'No';
    var hotkey = set.hotkey || 'none';
    var name = set.name || '(no name)';

    row.dataset.key = set.key;
    row.append(
        createCell('restore', createButton('Restore ' + name, showAll ? null : 'icon-arrow-up', 'Restore')),
        createCell('setName', createNameButton(set.name || '')),
        createCell('submit', createButton('Auto-submit: ' + submit, set.autoSubmit ? 'icon-ok' : 'icon-remove', submit)),
        createCell('remove', createButton('Delete ' + name, 'icon-trash')),
        createCell('export', createButton('Export ' + name, 'icon-share-alt')),
        createCell('hotkey', createButton('Hotkey: ' + hotkey, null, hotkey))
    );
    row.querySelector('.submit').classList.toggle('active', Boolean(set.autoSubmit));

    if (showAll) {
        // Sets of other pages must not be filled into this one
        row.querySelector('.restore').classList.add('disabled');
        row.querySelector('.restore button').disabled = true;
        row.append(createUrlCell(String(set.url || '')));
    }
    return row;
}

function createUrlCell(url) {
    var cell = createCell('url', url);

    if (isLinkable(url)) {
        var link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = url;
        cell.replaceChildren(link);
    }
    cell.title = url;
    return cell;
}

/* Validation */

function parseUrlOrNull(value) {
    try {
        return new URL(value);
    } catch (_e) {
        return null;
    }
}

function isLinkable(value) {
    var url = parseUrlOrNull(value);
    return url !== null && LINK_PROTOCOLS.includes(url.protocol);
}

// Accepts what the URL filter in utils.js can match: "*", http(s) and file URLs, and host[:port][/path]
function isMatchableUrl(value) {
    if (value === '*' || isLinkable(value)) {
        return true;
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^[/\\]/.test(value)) {
        return false;
    }

    // "javascript:alert(1)" and the like fail here, because the part after the colon is not a port
    var url = parseUrlOrNull('https://' + value);
    return url !== null && !url.username && !url.password;
}

function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringOrNull(value) {
    return value === null || typeof value === 'string';
}

function isFieldValue(value) {
    return isStringOrNull(value) || (Array.isArray(value) && value.every(function (item) {
        return isStringOrNull(item) ||
            (Array.isArray(item) && item.every(function (option) { return typeof option === 'string'; }));
    }));
}

function isValidContent(content) {
    try {
        var fields = JSON.parse(content);
        return isPlainObject(fields) && Object.values(fields).every(isFieldValue);
    } catch (_e) {
        return false;
    }
}

// Returns a message for the user, or null if the set can be imported.
function findImportProblem(set) {
    var types = { name: 'string', url: 'string', content: 'string', hotkey: 'string', submitQuery: 'string', autoSubmit: 'boolean' };

    if (!isPlainObject(set)) {
        return 'expected the JSON of one exported set';
    }

    for (var required of ['name', 'url', 'content']) {
        if (!Object.hasOwn(set, required)) return '"' + required + '" is missing';
    }

    for (var field of Object.keys(set)) {
        if (!Object.hasOwn(types, field)) return 'unknown field "' + field + '"';
        if (typeof set[field] !== types[field]) return '"' + field + '" must be a ' + types[field];
    }

    if (!isMatchableUrl(set.url)) {
        return '"url" must be a web address, a file URL or *';
    }
    if (!isValidContent(set.content)) {
        return '"content" is not valid form data';
    }
    if (set.hotkey) {
        var hotkeyCheck = normalizeHotkey(set.hotkey);
        if (hotkeyCheck.error) {
            return '"hotkey" is not valid (' + hotkeyCheck.error + ')';
        }
    }
    return null;
}

function isValidSelector(selector) {
    try {
        document.querySelector(selector);
        return true;
    } catch (_e) {
        return false;
    }
}

/* Actions */

// For example "example.com 2026-12-22 09:05"
function getDefaultName(url) {
    var now = new Date();
    var parts = [now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()].map(function (part) {
        return String(part).padStart(2, '0');
    });
    var host = (parseUrlOrNull(url) || {}).host || 'Local file';

    return host + ' ' + now.getFullYear() + '-' + parts[0] + '-' + parts[1] + ' ' + parts[2] + ':' + parts[3];
}

function storeForm() {
    hideBlocks();
    sendToPage({ action: 'store' }, function (response, tab) {
        addSet(getRandomStorageId(), {
            url: tab.url,
            autoSubmit: false,
            submitQuery: '',
            content: response.content,
            name: getDefaultName(tab.url),
            hotkey: ''
        }, refreshSetsList);
    });
}

function importSet() {
    var set;

    try {
        set = JSON.parse(byId('txtImportFormJson').value.trim());
    } catch (_e) {
        showError('Cannot import: this is not valid JSON. Paste the complete text of an export.');
        return;
    }

    var problem = findImportProblem(set);
    if (problem) {
        showError('Cannot import: ' + problem + '.');
        return;
    }

    if (set.hotkey) {
        set = Object.assign({}, set, { hotkey: normalizeHotkey(set.hotkey).hotkey });
    }

    withConsent(function () {
        addSet(getRandomStorageId(), set, function () {
            hideBlocks();
            refreshSetsList();
        });
    }, function () {
        byId('importBlock').hidden = false;
        byId('txtImportFormJson').focus();
    });
}

function clearShownSets() {
    var keys = getRows().map(function (row) { return row.dataset.key; });

    if (isShowingAll() || !keys.length) {
        return;
    }

    hideBlocks();
    if (confirm('Delete all sets shown for this page (' + keys.length + ')?')) {
        removeSets(keys, refreshSetsList);
    }
}

function removeSet(key, name) {
    if (confirm('Delete "' + name + '"?')) {
        removeSets([key], refreshSetsList);
    }
}

function toggleView() {
    hideError();
    hideBlocks();
    setMenuOpen(false);
    byId('sets').classList.toggle('allsets');
    refreshSetsList();
}

function showCurrentFilter() {
    chrome.storage.local.get(FILTER_KEY, function (items) {
        var filter = items && items[FILTER_KEY];
        var current = filter === FILTER_BY_PATH || filter === FILTER_BY_FULL ? filter : FILTER_BY_DOMAIN;

        document.querySelectorAll('a.filter').forEach(function (link) {
            link.querySelector('i').classList.toggle('icon-ok', link.id === current);
            link.setAttribute('aria-current', String(link.id === current));
        });
    });
}

function setFilter(filter) {
    queueStorage(function () { return callStorage('set', { [FILTER_KEY]: filter }); }, function () {
        showCurrentFilter();
        refreshSetsList();
    });
}

function restoreSet(key) {
    getDecryptedSet(key, function (set) {
        sendToPage({ action: 'fill', setSettings: set }, function () { window.close(); });
    });
}

function toggleAutoSubmit(key) {
    getSet(key, function (set) {
        if (set.autoSubmit) {
            updateSet(key, { autoSubmit: false }, refreshSetsList);
            return;
        }

        var query = prompt('Enter a CSS selector for the submit button to click automatically', set.submitQuery || DEFAULT_SUBMIT_QUERY);
        query = query && query.trim();

        if (!query) {
            return;
        }
        if (!isValidSelector(query)) {
            showError('Not a valid CSS selector: ' + query);
            return;
        }
        updateSet(key, { submitQuery: query, autoSubmit: true }, refreshSetsList);
    });
}

function exportSet(key) {
    getDecryptedSet(key, function (set) {
        openBlock('exportBlock', 'txtFormJson', JSON.stringify(set));
    });
}

function editHotkey(key) {
    getSet(key, function (set) {
        editedKey = key;
        byId('hHotkey').textContent = 'Type your hotkey for ' + (set.name || '(no name)');
        openBlock('hotkeyBlock', 'txtHotkey', set.hotkey || '');
    });
}

function closeHotkeyEditor() {
    hideBlocks();
    focusCell(findRow(editedKey), 'hotkey');
}

function saveHotkey() {
    var result = normalizeHotkey(byId('txtHotkey').value);

    if (result.error) {
        showError('Invalid hotkey: ' + result.error + '.');
        byId('txtHotkey').focus();
        return;
    }

    closeHotkeyEditor();
    updateSet(editedKey, { hotkey: result.hotkey }, refreshSetsList);
}

function editName(key, cell) {
    getSet(key, function (set) {
        if (cell.querySelector('input')) {
            return;
        }

        var original = set.name || '';
        var saved = original;
        var isEditing = true;
        var input = document.createElement('input');

        function save(name) {
            if (name !== saved) {
                saved = name;
                updateSet(key, { name: name });
            }
        }

        function typedName() {
            return input.value.trim() || original;
        }

        // Only this cell is redrawn: replacing the whole list on blur would
        // swallow the click on another button that caused the blur.
        function finish(name) {
            // Removing the focused input triggers another blur event
            if (!isEditing) return;
            isEditing = false;
            save(name);
            cell.replaceChildren(createNameButton(name));
        }

        input.type = 'text';
        input.className = 'txtSetName';
        input.setAttribute('aria-label', 'Set name');
        input.value = original;

        // Saved on every change because closing the popup does not reliably fire blur
        input.addEventListener('input', function () { save(typedName()); });
        input.addEventListener('blur', function () { finish(typedName()); });
        input.addEventListener('keydown', function (event) {
            if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) {
                return;
            }
            // Keeps Escape from closing the popup and Enter from pressing the button focused below
            event.preventDefault();
            finish(event.key === 'Enter' ? typedName() : original);
            cell.querySelector('button').focus();
        });

        cell.replaceChildren(input);
        input.focus();
        input.select();
    });
}

function handleRowClick(event) {
    var cell = event.target.closest('td');

    if (!cell || cell.querySelector('input')) {
        return;
    }

    var key = cell.parentElement.dataset.key;
    hideBlocks();

    if (cell.matches('.restore:not(.disabled)')) restoreSet(key);
    else if (cell.matches('.setName')) editName(key, cell);
    else if (cell.matches('.submit')) toggleAutoSubmit(key);
    else if (cell.matches('.remove')) removeSet(key, cell.parentElement.querySelector('.setName').textContent);
    else if (cell.matches('.export')) exportSet(key);
    else if (cell.matches('.hotkey')) editHotkey(key);
}

function init() {
    function onClick(id, handler) {
        byId(id).addEventListener('click', function (event) {
            event.preventDefault();
            handler();
        });
    }

    onClick('store', function () { withConsent(storeForm); });
    onClick('import', function () { openBlock('importBlock', 'txtImportFormJson', ''); });
    onClick('btnImportSave', importSet);
    onClick('btnConsent', giveConsent);
    onClick('btnConsentCancel', cancelConsent);
    onClick('btnImportClose', hideBlocks);
    onClick('btnExportClose', hideBlocks);
    onClick('btnHotkeySave', saveHotkey);
    onClick('btnHotkeyCancel', closeHotkeyEditor);
    onClick('clearall', clearShownSets);
    onClick('viewSets', toggleView);
    [FILTER_BY_DOMAIN, FILTER_BY_PATH, FILTER_BY_FULL].forEach(function (filter) {
        onClick(filter, function () { setFilter(filter); });
    });
    onClick('menuToggle', function () { setMenuOpen(byId('menu').hidden); });

    document.addEventListener('click', function (event) {
        if (!event.target.closest('#menu, #menuToggle')) setMenuOpen(false);
    });
    document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && !byId('menu').hidden) {
            // Close only the menu, not the popup
            event.preventDefault();
            setMenuOpen(false);
            byId('menuToggle').focus();
        }
    });

    byId('txtHotkey').addEventListener('keydown', function (event) {
        if (event.key === 'Enter') {
            // Saving moves the focus to a button, which this key press must not click
            event.preventDefault();
            saveHotkey();
        }
    });
    byId('sets').querySelector('tbody').addEventListener('click', handleRowClick);

    showCurrentFilter();
    refreshSetsList();
    encryptOldSets();
}

if (typeof module !== 'undefined') module.exports = { init, refreshSetsList, updateSet, sortBy, findImportProblem, isMatchableUrl, getRandomStorageId };
else document.addEventListener('DOMContentLoaded', init);
