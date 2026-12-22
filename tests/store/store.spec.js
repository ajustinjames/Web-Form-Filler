// Makes the Chrome Web Store pictures in store/ from the real extension: npm run screenshots
//
// The scenes find things by id and by the names of buttons, not by looks, so a redesign of the
// popup only needs a new run. Texts and sizes are here, the frame around the popup in frame.html.
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, makeSet, row, test } from '../e2e/fixtures.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PAGE_URL = 'http://shop.example/customers/new';

// Chrome does not show a popup larger than this
const MAX_POPUP = { width: 800, height: 600 };

const CUSTOMER = {
    first: 'Ada', last: 'Example', email: 'ada@shop.example', phone: '555-0142',
    address: '12 Sample Street, Springfield', country: 'us', start: '2027-01-15', notes: 'Prefers email.', news: 'true',
};

const SETS = {
    set_1: makeSet(PAGE_URL, CUSTOMER, { name: 'New customer, US', hotkey: 'ctrl+shift+u' }),
    set_2: makeSet(PAGE_URL, { ...CUSTOMER, country: 'uk' }, { name: 'New customer, UK', hotkey: 'ctrl+shift+k' }),
    set_3: makeSet(PAGE_URL, { user: 'qa' }, { name: 'QA login', autoSubmit: true, submitQuery: '#login' }),
    set_4: makeSet(PAGE_URL, { subject: 'Help' }, { name: 'Support ticket' }),
};

const dataUrl = (png) => `data:image/png;base64,${png.toString('base64')}`;

async function openDemo({ context, ext }) {
    const html = await readFile(join(ROOT, 'tests/store/demo.html'), 'utf8');
    await context.route('http://shop.example/**', (route) => route.fulfill(route.request().url().endsWith('.woff2')
        ? { path: join(ROOT, 'vendor/inter/inter-latin.woff2') }
        : { contentType: 'text/html', body: html }));
    await ext.seed(SETS);
    const target = await ext.openTarget(PAGE_URL);
    const popup = await ext.openPopup(target);
    await expect(popup.locator('#sets tbody tr')).toHaveCount(Object.keys(SETS).length);
    return { page: target.page, popup };
}

// Takes the popup at the size Chrome gives it: as wide and as tall as its content.
async function shootPopup(popup) {
    await popup.addStyleTag({ content: 'html { width: max-content; }' });
    const failedFonts = await popup.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].filter((font) => font.status === 'error').map((font) => font.family);
    });
    expect(failedFonts).toEqual([]);

    const width = Math.ceil(await popup.evaluate(() => document.documentElement.getBoundingClientRect().width));
    await popup.setViewportSize({ width, height: 10 });
    const size = await popup.evaluate(() => ({
        width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight,
    }));
    expect(size.width, 'the popup scrolls sideways').toBe(width);
    expect(size.width).toBeLessThanOrEqual(MAX_POPUP.width);
    expect(size.height).toBeLessThanOrEqual(MAX_POPUP.height);

    await popup.setViewportSize(size);
    return { image: dataUrl(await popup.screenshot({ animations: 'disabled' })), ...size };
}

async function compose(context, file, { title, text, popup, page, scale = 1.6, className = '', width = 1280, height = 800 }) {
    const frame = await context.newPage();
    await frame.setViewportSize({ width, height });
    await frame.goto(pathToFileURL(join(ROOT, 'tests/store/frame.html')).href);
    await frame.evaluate(async ({ title, text, icon, images, className }) => {
        document.body.className = className;
        document.querySelector('h1').textContent = title;
        document.querySelector('p').textContent = text;
        document.querySelector('#icon').src = icon;
        for (const [id, { image, width }] of Object.entries(images)) {
            const img = document.getElementById(id);
            img.src = image;
            img.width = width;
            img.hidden = false;
        }
        await Promise.all([document.fonts.ready, ...[...document.images].filter((img) => img.src).map((img) => img.decode())]);
    }, {
        title, text, className,
        icon: dataUrl(await readFile(join(ROOT, 'images/128.png'))),
        images: {
            ...(popup && { popup: { image: popup.image, width: popup.width * scale } }),
            ...(page && { page }),
        },
    });

    // Every visible picture and text must be inside the frame
    const cutOff = await frame.evaluate(() => [...document.querySelectorAll('h1, p, img:not([hidden])')]
        .filter((element) => element.checkVisibility())
        .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight;
        }).map((element) => element.id || element.tagName));
    expect(cutOff).toEqual([]);

    await mkdir(join(ROOT, 'store'), { recursive: true });
    // The store wants exact sizes, hence CSS pixels in spite of the scale factor of 2
    const png = await frame.screenshot({ path: join(ROOT, 'store', file), scale: 'css' });
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height]);
    // Color type 2: the store does not accept transparency
    expect(png[25]).toBe(2);
}

test('1 fill a form', async ({ context, ext }) => {
    const { page, popup } = await openDemo({ context, ext });
    const popupShot = await shootPopup(popup);
    await ext.restore(popup, 'New customer, US');
    await expect(page.locator('#email')).toHaveValue(CUSTOMER.email);
    await page.setViewportSize({ width: 640, height: 560 });
    await page.evaluate(() => document.fonts.ready);

    await compose(context, '1-fill-forms.png', {
        title: 'Fill web forms in one click',
        text: 'Save what you typed once, then restore it whenever you need it.',
        popup: popupShot,
        page: { image: dataUrl(await page.screenshot({ animations: 'disabled' })), width: 640 },
        scale: 1.15,
        className: 'with-page',
    });
});

test('2 list of sets', async ({ context, ext }) => {
    const { popup } = await openDemo({ context, ext });
    await compose(context, '2-saved-sets.png', {
        title: 'A saved set for every case',
        text: 'Name them, export them, and submit the form automatically if you like.',
        popup: await shootPopup(popup),
        scale: 1.85,
    });
});

test('3 hotkeys', async ({ context, ext }) => {
    const { popup } = await openDemo({ context, ext });
    await row(popup, 'QA login').getByRole('button', { name: /^Hotkey:/ }).click();
    await popup.locator('#txtHotkey').fill('ctrl+shift+l');
    await compose(context, '3-hotkeys.png', {
        title: 'Restore with a hotkey',
        text: 'Give any set a keyboard shortcut and skip the popup.',
        popup: await shootPopup(popup),
        scale: 1.4,
    });
});

test('4 filters', async ({ context, ext }) => {
    const { popup } = await openDemo({ context, ext });
    await popup.getByRole('button', { name: 'Options' }).click();
    await compose(context, '4-filters.png', {
        title: 'Only the sets that fit the page',
        text: 'Match by domain, path or full URL. Everything stays in your browser.',
        popup: await shootPopup(popup),
        scale: 1.8,
    });
});

test('5 dark mode', async ({ context, ext }) => {
    const { popup } = await openDemo({ context, ext });
    await popup.emulateMedia({ colorScheme: 'dark' });
    await compose(context, '5-dark-mode.png', {
        title: 'Dark mode included',
        text: 'Follows your system setting.',
        popup: await shootPopup(popup),
        scale: 1.85,
        className: 'dark',
    });
});

test('small promo tile', async ({ context }) => {
    await compose(context, 'promo-tile-440x280.png', {
        title: 'Web Form Filler',
        text: 'Save and restore web forms.',
        className: 'tile',
        width: 440,
        height: 280,
    });
});
