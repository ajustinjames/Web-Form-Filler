// Calls back only when the background answered.
function askBackground(message, callback) {
    try {
        chrome.runtime.sendMessage(message, function (response) {
            if (!chrome.runtime.lastError) {
                callback(response);
            }
        });
    } catch (_e) {
        // The extension was reloaded or removed and this script is orphaned:
        // stop swallowing the page's key presses.
        Mousetrap.reset();
    }
}

function bindHotkeys() {
    askBackground({ action: 'gethotkeys', url: location.href }, function (hotkeys) {
        if (!Array.isArray(hotkeys)) {
            return;
        }

        Mousetrap.reset();
        Mousetrap.bind(hotkeys, handleHotkey);
    });
}

function handleHotkey(event, hotkey) {
    // Pages can dispatch fake key events; only a real key press may release saved data
    if (event.isTrusted !== true) {
        return true;
    }

    askBackground({ action: 'hotkey', code: hotkey, url: location.href }, function (set) {
        try {
            fillForm(set);
        } catch (e) {
            console.warn('Web Form Filler: ' + e.message);
        }
    });

    // Tells Mousetrap to prevent the browser's default action
    return false;
}

// Option on a Mac types characters (option+l is "@" on a German keyboard), and so do dead keys.
// Such a key press reports the character instead of the key named in the hotkey.
function isTypingWithAlt(event, combo) {
    return event.altKey && !event.ctrlKey && !event.metaKey &&
        (event.key === 'Dead' || (event.key.length === 1 && event.key.toLowerCase() !== combo.slice(-1)));
}

// Mousetrap ignores hotkeys while a form field has focus, which is where focus usually is.
// Let combos with a modifier other than shift through, unless they type something.
function allowModifierHotkeysInFields() {
    // Only the prototype works: Mousetrap.stopCallback is a wrapper that key handling never uses
    var defaultStopCallback = Mousetrap.prototype.stopCallback;

    Mousetrap.prototype.stopCallback = function (event, element, combo) {
        if (/\b(ctrl|alt|option|meta|command|mod)\+/.test(combo) && !isTypingWithAlt(event, combo)) {
            // AltGr looks like ctrl+alt on Windows but types characters such as @
            return event.getModifierState('AltGraph');
        }

        return defaultStopCallback.apply(this, arguments);
    };
}

function fillForm(set) {
    if (!set) {
        throw new Error('Saved set not found');
    }

    var data = JSON.parse(set.content);

    if (typeof data !== 'object' || data === null) {
        throw new Error('Saved set has no form data');
    }

    Object.keys(data).forEach(function (key) {
        data[key] = replaceParameters(data[key]);
    });

    fillFields(document, data);

    if (set.autoSubmit) {
        submitForm(set.submitQuery);
    }
}

function submitForm(query) {
    if (!query) {
        alert('Invalid submit query selector');
        return;
    }

    try {
        var button = document.querySelector(query);

        if (button) {
            button.click();
        } else {
            alert('Submit button query returned no results');
        }
    } catch (e) {
        alert('Error in submit query: ' + e.message);
    }
}

function handleMessage(request, sender, sendResponse) {
    try {
        switch (request.action) {
            case 'store':
                // document rather than document.body, which may not exist
                sendResponse({ content: JSON.stringify(serializeForm(document)) });
                break;

            case 'fill':
                fillForm(request.setSettings);
                sendResponse({});
                break;
        }
    } catch (e) {
        sendResponse({ error: true, message: e.message });
    }
}

function getBinding(set) {
    return set && set.hotkey ? set.hotkey + ' ' + set.url : '';
}

// Runs in every open tab on every write (each keystroke of a rename, for one),
// so only ask for the hotkeys again when they may differ.
function handleStorageChange(changes, area) {
    var affectsHotkeys = Object.keys(changes).some(function (key) {
        return key === 'filter' || getBinding(changes[key].oldValue) !== getBinding(changes[key].newValue);
    });

    if (area === 'local' && affectsHotkeys) {
        bindHotkeys();
    }
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
    chrome.runtime.onMessage.addListener(handleMessage);
    chrome.storage.onChanged.addListener(handleStorageChange);
    allowModifierHotkeysInFields();
    bindHotkeys();
}

if (typeof module !== 'undefined') module.exports = { bindHotkeys, handleHotkey, handleMessage, handleStorageChange };
