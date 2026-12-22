import { expect, makeSet, row, test } from './fixtures.js';

const rows = (popup) => popup.locator('#sets tbody tr');

test('a rename is kept when the popup closes straight away', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({ set_1: makeSet(url, {}, { name: 'before' }) });
    const target = await ext.openTarget(url);
    const popup = await ext.openPopup(target);

    await row(popup, 'before').getByRole('button', { name: 'Rename before' }).click();
    await popup.getByRole('textbox', { name: 'Set name' }).fill('after');
    await popup.close();

    await expect.poll(async () => (await ext.sets())[0].name).toBe('after');
    await expect(row(await ext.openPopup(target), 'after')).toBeVisible();
});

test('a hotkey goes to the row being edited after cancelling another', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({ set_1: makeSet(url, {}, { name: 'a' }), set_2: makeSet(url, {}, { name: 'b' }) });
    const popup = await ext.openPopup(await ext.openTarget(url));

    await row(popup, 'a').getByRole('button', { name: /^Hotkey:/ }).click();
    await popup.locator('#txtHotkey').fill('ctrl+shift+y');
    await popup.locator('#btnHotkeyCancel').click();
    await row(popup, 'b').getByRole('button', { name: /^Hotkey:/ }).click();
    await popup.locator('#txtHotkey').fill('ctrl+shift+u');
    // A real Enter must save without also clicking the button that gets the focus
    await popup.keyboard.press('Enter');

    await expect(row(popup, 'b').getByRole('button', { name: 'Hotkey: ctrl+shift+u' })).toBeVisible();
    await expect(row(popup, 'a').getByRole('button', { name: 'Hotkey: none' })).toBeVisible();
    await expect(row(popup, 'b').getByRole('button', { name: /^Hotkey:/ })).toBeFocused();
    await expect(popup.locator('#hotkeyBlock')).toBeHidden();
    const { set_1: a, set_2: b } = await ext.storage();
    expect([a.hotkey, b.hotkey]).toEqual(['', 'ctrl+shift+u']);
});

test('clearing asks first and removes only the sets of this page', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({
        set_1: makeSet(url, {}, { name: 'a' }),
        set_2: makeSet(url, {}, { name: 'b' }),
        set_3: makeSet(`${server.localhost}/pair`, {}, { name: 'elsewhere' }),
    });
    const popup = await ext.openPopup(await ext.openTarget(url));
    await expect(rows(popup)).toHaveCount(2);
    const clear = popup.getByRole('button', { name: 'Clear' });
    const questions = [];

    popup.once('dialog', (dialog) => {
        questions.push(dialog.type());
        return dialog.dismiss();
    });
    await clear.click();
    expect(questions).toEqual(['confirm']);
    await expect(rows(popup)).toHaveCount(2);
    expect(await ext.sets()).toHaveLength(3);

    popup.once('dialog', (dialog) => dialog.accept());
    await clear.click();
    await expect(rows(popup)).toHaveCount(0);
    await expect.poll(async () => (await ext.sets()).map((set) => set.name)).toEqual(['elsewhere']);
});

test('view all saved sets toggles both ways', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    await ext.seed({
        set_1: makeSet(url, {}, { name: 'here' }),
        set_2: makeSet(`${server.localhost}/pair`, {}, { name: 'elsewhere' }),
    });
    const popup = await ext.openPopup(await ext.openTarget(url));
    const toggle = async (label) => {
        await popup.getByRole('button', { name: 'Options' }).click();
        await popup.getByRole('link', { name: label }).click();
    };
    await expect(rows(popup)).toHaveCount(1);

    await toggle('View all saved sets');
    await expect(rows(popup)).toHaveCount(2);
    await expect(row(popup, 'elsewhere').getByRole('link')).toHaveText(`${server.localhost}/pair`);
    // Sets of other pages must not be filled into this one
    await expect(row(popup, 'elsewhere').locator('td.restore')).toBeHidden();
    await expect(row(popup, 'elsewhere').locator('td.restore button')).toBeDisabled();
    await expect(popup.getByRole('button', { name: 'Clear' })).toBeDisabled();

    await toggle('View sets for this page');
    await expect(rows(popup)).toHaveCount(1);
    await expect(row(popup, 'here').getByRole('button', { name: 'Restore' })).toBeEnabled();
    await expect(popup.locator('th.url')).toBeHidden();
});

test('an exported set can be imported again unchanged', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    const original = makeSet(url, { first: 'x "quoted" <b>', second: ['a', null] }, {
        name: 'trip', hotkey: 'ctrl+shift+y', submitQuery: '#go', autoSubmit: true,
    });
    await ext.seed({ set_1: original });
    const popup = await ext.openPopup(await ext.openTarget(url));

    await row(popup, 'trip').getByRole('button', { name: 'Export' }).click();
    await expect(popup.locator('#txtFormJson')).not.toHaveValue('');
    const exported = await popup.locator('#txtFormJson').inputValue();
    await popup.locator('#btnExportClose').click();
    popup.once('dialog', (dialog) => dialog.accept());
    await row(popup, 'trip').getByRole('button', { name: 'Delete' }).click();
    await expect(rows(popup)).toHaveCount(0);

    await popup.getByRole('button', { name: 'Import' }).click();
    await popup.locator('#txtImportFormJson').fill(exported);
    await popup.locator('#btnImportSave').click();

    await expect(row(popup, 'trip')).toBeVisible();
    expect(await ext.sets()).toEqual([original]);
});

test('a malformed import shows an error and stores nothing', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    const popup = await ext.openPopup(await ext.openTarget(url));
    await popup.getByRole('button', { name: 'Import' }).click();

    const bad = [
        '{"name": "x", ',
        '[]',
        JSON.stringify({ name: 'x', url }),
        JSON.stringify(makeSet('javascript:alert(1)', {})),
        JSON.stringify({ ...makeSet(url, {}), content: 'not json' }),
    ];
    for (const text of bad) {
        await popup.locator('#txtImportFormJson').fill(text);
        await popup.locator('#btnImportSave').click();
        await expect(popup.getByRole('alert'), text).toContainText('Cannot import');
        // Reopening the block clears the error, so the next one is a new one
        await popup.getByRole('button', { name: 'Import' }).click();
        await expect(popup.getByRole('alert')).toBeHidden();
    }
    expect(await ext.storage()).toEqual({});
});

test('the popup lists 500 sets in reasonable time', async ({ ext, server }) => {
    const url = `${server.ip}/form`;
    const fields = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`field_${i}`, `value number ${i}`]));
    await ext.seed(Object.fromEntries(Array.from({ length: 500 }, (_, i) =>
        [`set_${i}`, makeSet(url, fields, { name: `set ${String(i).padStart(3, '0')}` })])));
    const target = await ext.openTarget(url);

    const start = Date.now();
    const popup = await ext.openPopup(target);
    await expect(rows(popup)).toHaveCount(500);
    const elapsed = Date.now() - start;

    console.log(`Popup with 500 sets rendered in ${elapsed} ms`);
    await expect(row(popup, 'set 499')).toBeAttached();
    // Generous on purpose: CI machines vary a lot
    expect(elapsed).toBeLessThan(5_000);
});
