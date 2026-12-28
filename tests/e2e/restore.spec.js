import { expect, makeSet, row, test } from './fixtures.js';

// Values typed into the form, keyed by element id
const TYPED = {
    f_text: 'Ada Lovelace',
    f_password: 's3cret!',
    f_email: 'ada@example.com',
    f_number: '42',
    f_tel: '+1 555 0100',
    f_url: 'https://example.com/ada',
    f_search: 'engines',
    f_date: '2026-03-04',
    f_time: '13:45',
    f_month: '2026-07',
    f_week: '2026-W09',
    f_color: '#ff8800',
    f_range: '73',
    f_datetime: '2026-03-04T13:45',
    f_textarea: 'line one\nline two',
    address__line: '12 Analytical Row',
};

const CHECKED = ['size_m', 'topping_cheese', 'topping_olives', 'f_checkbox'];

const field = (page, key) => page.locator(`[data-k="${key}"]`);

function formState(page) {
    return page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('[data-k]'), (el) => {
        if (el.type === 'checkbox' || el.type === 'radio') return [el.dataset.k, el.checked];
        if (el.type === 'select-multiple') return [el.dataset.k, Array.from(el.selectedOptions, (o) => o.value)];
        return [el.dataset.k, el.value];
    })));
}

test('saves every supported field type through the popup and restores it', async ({ ext, server }) => {
    const target = await ext.openTarget(`${server.ip}/form`);
    const { page } = target;
    await ext.seed({});
    const empty = await formState(page);

    for (const [key, value] of Object.entries(TYPED)) await field(page, key).fill(value);
    for (const key of CHECKED) await field(page, key).check();
    await field(page, 'f_select').selectOption('blue');
    await field(page, 'f_multi').selectOption(['a', 'c']);
    await field(page, 'tag_0').fill('first');
    await field(page, 'tag_1').fill('second');
    await field(page, 'user__first').fill('Ada');
    await page.evaluate(() => {
        document.getElementById('f_readonly').value = 'saved-readonly';
        document.getElementById('f_disabled').value = 'saved-disabled';
    });
    await field(page, 'f_file').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') });
    const filled = await formState(page);

    let popup = await ext.openPopup(target);
    await popup.getByRole('button', { name: 'Save form' }).click();
    await expect(popup.locator('#sets tbody tr')).toHaveCount(1);
    await expect(popup.locator('#error')).toBeHidden();

    const [saved] = await ext.sets();
    const content = JSON.parse(saved.content);
    expect(saved.url).toBe(`${server.ip}/form`);
    expect(Object.keys(content)).not.toContain('f_hidden');
    expect(Object.keys(content)).not.toContain('f_file');

    await page.reload();
    expect(await formState(page)).toEqual(empty);
    // Restoring must not touch these, so give them something that differs from the saved value
    await page.evaluate(() => {
        document.getElementById('f_readonly').value = 'current-readonly';
        document.getElementById('f_disabled').value = 'current-disabled';
    });

    await ext.restore(popup, saved.name);

    await expect.poll(() => formState(page)).toEqual({
        ...filled,
        f_readonly: 'current-readonly',
        f_disabled: 'current-disabled',
        // Browsers do not let scripts restore a file
        f_file: '',
    });
});

test('restoring fires input and change in the page, and nothing on untouched fields', async ({ ext, server }) => {
    const url = `${server.ip}/form`;
    await ext.seed({
        set_1: makeSet(url, {
            f_text: 'x', f_textarea: 'y', f_select: 'red', f_multi: ['b'], f_checkbox: 'true', size: 's',
        }),
    });
    const target = await ext.openTarget(url);
    const popup = await ext.openPopup(target);

    await ext.restore(popup, 'set');
    await expect(field(target.page, 'f_text')).toHaveValue('x');

    const events = await target.page.evaluate(() => window.events);
    const filled = ['f_text', 'f_textarea', 'f_select', 'f_multi', 'f_checkbox', 'size_s'];
    for (const key of filled) {
        expect(events, `events on ${key}`).toEqual(expect.arrayContaining([`${key}:input`, `${key}:change`]));
    }
    expect([...new Set(events.map((event) => event.split(':')[0]))].sort()).toEqual([...filled].sort());
});

test('restores data saved by the previous version', async ({ ext, server }) => {
    const url = `${server.ip}/form`;
    // jQuery serialisation: strings for checkboxes, an array for a multi-select, and same-name
    // text fields joined with commas. The very first versions used keys without a prefix.
    await ext.seed({
        1400000000000: makeSet(url, {
            f_text: 'old, with comma',
            f_checkbox: 'true',
            f_multi: ['a', 'b'],
            f_select: 'blue',
            size: 'm',
            tag: 'first,second',
        }, { name: 'legacy' }),
        set_off: makeSet(url, { f_checkbox: 'false' }, { name: 'legacy-off' }),
    });
    const target = await ext.openTarget(url);
    const { page } = target;

    await ext.restore(await ext.openPopup(target), 'legacy');

    await expect(field(page, 'f_text')).toHaveValue('old, with comma');
    await expect(field(page, 'f_checkbox')).toBeChecked();
    await expect(field(page, 'f_multi')).toHaveValues(['a', 'b']);
    await expect(field(page, 'f_select')).toHaveValue('blue');
    await expect(field(page, 'size_m')).toBeChecked();
    // As the previous version did: the joined string goes into each of the fields
    await expect(field(page, 'tag_0')).toHaveValue('first,second');
    await expect(field(page, 'tag_1')).toHaveValue('first,second');

    await ext.restore(await ext.openPopup(target), 'legacy-off');
    await expect(field(page, 'f_checkbox')).not.toBeChecked();
});

test('expands random parameters and leaves other braces alone', async ({ ext, server }) => {
    const url = `${server.ip}/form`;
    await ext.seed({ set_1: makeSet(url, { f_text: 'id-{randomNumber:4}', f_search: '{unknown}' }) });
    const target = await ext.openTarget(url);
    const popup = await ext.openPopup(target);
    await expect(row(popup, 'set')).toBeVisible();

    await ext.restore(popup, 'set');

    await expect(field(target.page, 'f_text')).toHaveValue(/^id-\d{4}$/);
    await expect(field(target.page, 'f_search')).toHaveValue('{unknown}');
});

test('leaves a dropdown unchanged when its saved option no longer exists', async ({ ext, server }) => {
    const url = `${server.ip}/form`;
    await ext.seed({ set_1: makeSet(url, { f_select: 'deleted-option', f_text: 'ok' }) });
    const target = await ext.openTarget(url);
    const { page } = target;
    await field(page, 'f_select').selectOption('red');
    await page.evaluate(() => { window.events.length = 0; });

    await ext.restore(await ext.openPopup(target), 'set');

    await expect(field(page, 'f_text')).toHaveValue('ok');
    await expect(field(page, 'f_select')).toHaveValue('red');
    expect(await page.evaluate(() => window.events)).toEqual(['f_text:input', 'f_text:change']);
});
