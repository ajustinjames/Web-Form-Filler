// Encryption of saved values. Shared by the popup (script tag) and the service worker (importScripts).
//
// The values of every set are encrypted with one random AES-256 key, which is stored beside the sets.
// This keeps them out of plain sight in the browser profile. It does not protect them from someone
// who can open or copy the whole profile.

// Storage key of the encryption key. Its value is a string, so it is never taken for a set.
var ENCRYPTION_KEY = 'encryptionKey';

function toBase64(bytes) {
    var binary = '';
    // In pieces, because a call can only take so many arguments
    for (var i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    return btoa(binary);
}

function fromBase64(text) {
    return Uint8Array.from(atob(text), function (char) { return char.charCodeAt(0); });
}

function createKeyText() {
    return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

function importKey(keyText) {
    return crypto.subtle.importKey('raw', fromBase64(keyText), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// Replaces "content" with "encrypted"
async function encryptSet(key, set) {
    var { content, ...encrypted } = set;
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(content));

    encrypted.encrypted = { iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
    return encrypted;
}

// Rejects if the key is wrong or the data was changed
async function decryptSet(key, set) {
    var { encrypted, ...decrypted } = set;

    try {
        var data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(encrypted.iv) }, key, fromBase64(encrypted.data));
        decrypted.content = new TextDecoder().decode(data);
    } catch (_e) {
        throw new Error('"' + set.name + '" is damaged and cannot be decrypted');
    }
    return decrypted;
}

if (typeof module !== 'undefined') module.exports = { ENCRYPTION_KEY, createKeyText, importKey, encryptSet, decryptSet };
