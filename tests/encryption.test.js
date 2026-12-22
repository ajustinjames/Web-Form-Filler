// @vitest-environment node
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { createKeyText, importKey, encryptSet, decryptSet } = require('../javascripts/encryption.js');

const set = { name: 'A', url: 'https://a.com', hotkey: 'ctrl+1', content: '{"name":"Zoë 🦊","long":"' + 'x'.repeat(100000) + '"}' };

it('makes a new 256-bit key each time', () => {
    expect(atob(createKeyText())).toHaveLength(32);
    expect(createKeyText()).not.toBe(createKeyText());
});

it('gives sets back unchanged, including emoji and long values', async () => {
    const key = await importKey(createKeyText());
    const encrypted = await encryptSet(key, set);
    expect(encrypted).toEqual({ name: 'A', url: 'https://a.com', hotkey: 'ctrl+1', encrypted: { iv: expect.any(String), data: expect.any(String) } });
    expect(await decryptSet(key, encrypted)).toEqual(set);
});

it('refuses another key and changed data', async () => {
    const key = await importKey(createKeyText());
    const encrypted = await encryptSet(key, set);
    await expect(decryptSet(await importKey(createKeyText()), encrypted)).rejects.toThrow('damaged');
    const { data } = encrypted.encrypted;
    encrypted.encrypted.data = (data[0] === 'A' ? 'B' : 'A') + data.slice(1);
    await expect(decryptSet(key, encrypted)).rejects.toThrow('damaged');
});
