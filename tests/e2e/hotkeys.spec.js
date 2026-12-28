import { expect, makeSet, pressUntilFilled, row, test } from './fixtures.js';

async function setHotkey(popup, name, hotkey) {
    await row(popup, name).getByRole('button', { name: /^Hotkey:/ }).click();
    await popup.locator('#txtHotkey').fill(hotkey);
    await popup.locator('#btnHotkeySave').click();
    await expect(row(popup, name).getByRole('button', { name: `Hotkey: ${hotkey}` })).toBeVisible();
}

test('a hotkey set in the popup works in an open tab, also from a text field', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({
        set_1: makeSet(url, { first: 'one' }, { name: 'modifier' }),
        set_2: makeSet(url, { second: 'two' }, { name: 'shift' }),
    });
    const target = await ext.openTarget(url);
    const { page } = target;
    const popup = await ext.openPopup(target);
    await setHotkey(popup, 'modifier', 'ctrl+shift+y');
    await setHotkey(popup, 'shift', 'shift+k');
    await popup.close();
    await page.bringToFront();
    const first = page.locator('#first');
    const second = page.locator('#second');
    const focus = page.locator('#focus');

    // Proves both are bound, without a reload
    await pressUntilFilled(page, 'Shift+K', second, 'two');
    await focus.focus();
    await pressUntilFilled(page, 'Control+Shift+Y', first, 'one');
    await expect(focus).toHaveValue('');

    await first.fill('');
    await second.fill('');
    await focus.focus();
    await page.keyboard.press('Shift+K');
    // The later hotkey is handled after anything Shift+K had started
    await page.keyboard.press('Control+Shift+Y');
    await expect(first).toHaveValue('one');
    await expect(focus).toHaveValue('K');
    await expect(second).toHaveValue('');
});

test('key events made up by the page do not fill anything', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({
        set_1: makeSet(url, { first: 'secret' }, { name: 'a', hotkey: 'ctrl+shift+y' }),
        set_2: makeSet(url, { second: 'sentinel' }, { name: 'b', hotkey: 'ctrl+shift+u' }),
    });
    const { page } = await ext.openTarget(url);
    const first = page.locator('#first');
    const second = page.locator('#second');

    // Wait until the hotkeys are bound, then start over
    await pressUntilFilled(page, 'Control+Shift+U', second, 'sentinel');
    await second.fill('');
    await second.blur();

    await page.evaluate(() => {
        for (const type of ['keydown', 'keypress', 'keyup']) {
            document.body.dispatchEvent(new KeyboardEvent(type, {
                key: 'Y', code: 'KeyY', keyCode: 89, which: 89, ctrlKey: true, shiftKey: true, bubbles: true,
            }));
        }
    });
    // Once a later real hotkey has been served, the fake one would have been too
    await page.keyboard.press('Control+Shift+U');
    await expect(second).toHaveValue('sentinel');
    await expect(first).toHaveValue('');

    // Positive control: the same combination really pressed does fill
    await page.keyboard.press('Control+Shift+Y');
    await expect(first).toHaveValue('secret');
});

for (const [where, suffix] of [['query', '/pair?q=@localhost'], ['fragment', '/pair#@localhost']]) {
    test(`another host's set is not offered to a page with @host in its ${where}`, async ({ ext, server }) => {
        const port = new URL(server.localhost).port;
        const url = `${server.ip}${suffix.replace('localhost', `localhost:${port}/`)}`;
        await ext.seed({
            set_1: makeSet(`${server.localhost}/`, { first: 'secret' }, { name: 'victim', hotkey: 'ctrl+shift+y' }),
            set_2: makeSet(`${server.ip}/`, { second: 'own' }, { name: 'own', hotkey: 'ctrl+shift+u' }),
        });
        const target = await ext.openTarget(url);
        const { page } = target;

        const popup = await ext.openPopup(target);
        await expect(row(popup, 'own')).toBeVisible();
        await expect(popup.locator('#sets tbody tr')).toHaveCount(1);
        await popup.close();
        await page.bringToFront();

        const second = page.locator('#second');
        await pressUntilFilled(page, 'Control+Shift+U', second, 'own');
        await second.fill('');
        await page.keyboard.press('Control+Shift+Y');
        await page.keyboard.press('Control+Shift+U');
        await expect(second).toHaveValue('own');
        await expect(page.locator('#first')).toHaveValue('');
    });
}

test('auto-submit clicks the button matching the selector entered in the popup', async ({ ext, server }) => {
    const url = `${server.ip}/login`;
    await ext.seed({ set_1: makeSet(url, { user: 'ada' }) });
    const target = await ext.openTarget(url);
    const popup = await ext.openPopup(target);

    popup.once('dialog', (dialog) => dialog.accept('#go'));
    await row(popup, 'set').getByRole('button', { name: /^Auto-submit:/ }).click();
    await expect(row(popup, 'set').getByRole('button', { name: 'Auto-submit: Yes' })).toBeVisible();
    expect(await ext.sets()).toMatchObject([{ autoSubmit: true, submitQuery: '#go' }]);

    await ext.restore(popup, 'set');

    await expect(target.page.locator('#user')).toHaveValue('ada');
    await expect.poll(() => target.page.evaluate(() => window.clicked)).toEqual(['go']);
});

test('uppercase and aliased hotkeys are normalized, and unknown modifiers are rejected', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({
        set_1: makeSet(url, { first: 'legacy' }, { name: 'legacy', hotkey: 'Ctrl+Shift+U' }),
        set_2: makeSet(url, { second: 'typed' }, { name: 'typed' }),
    });
    const target = await ext.openTarget(url);
    const { page } = target;

    // Legacy unnormalized hotkey works right away without opening the popup
    await pressUntilFilled(page, 'Control+Shift+U', page.locator('#first'), 'legacy');

    const popup = await ext.openPopup(target);
    await row(popup, 'typed').getByRole('button', { name: /^Hotkey:/ }).click();
    await popup.locator('#txtHotkey').fill('super+y');
    await popup.locator('#btnHotkeySave').click();
    await expect(popup.locator('#error')).toContainText('unknown modifier "super"');
    await expect(popup.locator('#hotkeyBlock')).toBeVisible();

    await popup.locator('#txtHotkey').fill('Control + Shift + Y');
    await popup.locator('#btnHotkeySave').click();
    await expect(row(popup, 'typed').getByRole('button', { name: 'Hotkey: ctrl+shift+y' })).toBeVisible();
    await popup.close();
    await page.bringToFront();

    await pressUntilFilled(page, 'Control+Shift+Y', page.locator('#second'), 'typed');
});
