import { expect, makeSet, pressUntilFilled, test } from './fixtures.js';

const SECRET = 'hunter2-secret';

const rawStorage = async (ext) => JSON.stringify(await ext.storage());

test('asks for consent before the first save and stores no readable values', async ({ ext, server }) => {
    const target = await ext.openTarget(`${server.ip}/pair`);
    await target.page.locator('#first').fill(SECRET);
    const popup = await ext.openPopup(target);

    await popup.getByRole('button', { name: 'Save form' }).click();
    await expect(popup.locator('#consentBlock')).toBeVisible();
    expect(await ext.storage()).toEqual({});

    await popup.getByRole('button', { name: 'Agree and continue' }).click();
    await expect(popup.locator('#sets tbody tr')).toHaveCount(1);
    expect(await rawStorage(ext)).not.toContain(SECRET);
    expect(JSON.parse((await ext.sets())[0].content)).toMatchObject({ first: SECRET });
});

test('sets of earlier versions are encrypted and still work', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    const old = makeSet(url, { first: SECRET }, { name: 'old', hotkey: 'ctrl+shift+y' });
    await ext.seed({ set_1: old });
    const target = await ext.openTarget(url);
    const first = target.page.locator('#first');

    // Hotkeys must also work before the popup has been opened after the update
    await pressUntilFilled(target.page, 'Control+Shift+Y', first, SECRET);
    await first.fill('');

    const popup = await ext.openPopup(target);
    await expect.poll(() => rawStorage(ext)).not.toContain(SECRET);
    expect(await ext.sets()).toEqual([old]);

    await ext.restore(popup, 'old');
    await expect(first).toHaveValue(SECRET);
    await first.fill('');
    await target.page.bringToFront();
    await pressUntilFilled(target.page, 'Control+Shift+Y', first, SECRET);
});

test('upgraded users without stored consent can restore old sets and are asked before saving a new one', async ({ ext, server }) => {
    const url = `${server.ip}/pair`;
    const old = makeSet(url, { first: SECRET }, { name: 'before-upgrade' });
    await ext.worker.evaluate((data) => chrome.storage.local.set(data), { set_1: old });
    const target = await ext.openTarget(url);
    const popup = await ext.openPopup(target);

    await expect.poll(() => rawStorage(ext)).not.toContain(SECRET);
    await ext.restore(popup, 'before-upgrade');
    await expect(target.page.locator('#first')).toHaveValue(SECRET);

    await target.page.locator('#second').fill('new-value');
    const popup2 = await ext.openPopup(target);
    await popup2.getByRole('button', { name: 'Save form' }).click();
    await expect(popup2.locator('#consentBlock')).toBeVisible();
    await popup2.getByRole('button', { name: 'Agree and continue' }).click();
    await expect(popup2.locator('#sets tbody tr')).toHaveCount(2);
    expect(await rawStorage(ext)).not.toContain('new-value');
});
