import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { serializeForm, fillFields, replaceParameters, randomString, MAX_RANDOM_LENGTH } = require('../javascripts/form_data.js');

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function render(html) {
    document.body.innerHTML = html;
}

// What the extension stores and later reads back
function save() {
    return JSON.parse(JSON.stringify(serializeForm(document.body)));
}

function fill(data) {
    fillFields(document.body, data);
}

function recordEvents(element) {
    const events = [];
    for (const type of ['click', 'input', 'change', 'blur']) {
        element.addEventListener(type, () => events.push(type));
    }
    return events;
}

afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

describe('save and restore', () => {
    it('round-trips a form with every kind of field', () => {
        const textLike = {
            text: 'Ann', password: 'p,w', email: 'a@b.co', number: '42', search: 'cats', tel: '555',
            url: 'https://a.co/', date: '2024-02-03', time: '13:45', 'datetime-local': '2024-02-03T13:45',
            month: '2024-02', week: '2024-W06', color: '#ff8800', range: '70', 'made-up-type': 'x',
        };
        const inputs = Object.keys(textLike).map((type) => `<input type="${type}" id="f-${type}">`).join('');
        render(`<form>${inputs}
            <input name="untyped">
            <textarea name="bio"></textarea>
            <input type="checkbox" id="on"><input type="checkbox" id="off">
            <input type="radio" name="size" value="s"><input type="radio" name="size" value="m">
            <select name="country"><option value="">-</option><option value="de">DE</option></select>
            <select name="tags" multiple><option>a</option><option>b</option><option>c</option></select>
        </form>`);
        for (const [type, value] of Object.entries(textLike)) $(`#f-${type}`).value = value;
        $('[name=untyped]').value = 'plain';
        $('[name=bio]').value = 'line 1\nline 2';
        $('#on').checked = true;
        $('[value=m]').checked = true;
        $('[name=country]').value = 'de';
        $$('[name=tags] option').forEach((option) => { option.selected = option.value !== 'b'; });

        const saved = save();
        $('form').reset();
        $('#off').checked = true;
        expect(save()).not.toEqual(saved);

        fill(saved);

        for (const [type, value] of Object.entries(textLike)) expect($(`#f-${type}`).value, type).toBe(value);
        expect($('[name=untyped]').value).toBe('plain');
        expect($('[name=bio]').value).toBe('line 1\nline 2');
        expect($('#on').checked).toBe(true);
        expect($('#off').checked).toBe(false);
        expect($('[value=m]').checked).toBe(true);
        expect($('[name=country]').value).toBe('de');
        expect($$('[name=tags] option').map((option) => option.selected)).toEqual([true, false, true]);
    });

    it('keeps the values of fields sharing a name apart', () => {
        render('<input name="phone" value="1"><input name="phone"><textarea name="phone">3</textarea>');
        const saved = save();
        expect(saved).toEqual({ phone: ['1', null, '3'] });

        render('<input name="phone"><input name="phone" value="keep"><textarea name="phone"></textarea>');
        fill(saved);
        expect($$('[name=phone]').map((field) => field.value)).toEqual(['1', 'keep', '3']);
    });

    it('restores each checkbox of a same-name group', () => {
        const html = '<input type="checkbox" name="c" value="x"><input type="checkbox" name="c" value="y"><input type="checkbox" name="c" value="z">';
        render(html);
        $('[value=x]').checked = true;
        $('[value=z]').checked = true;
        const saved = save();

        render(html);
        $('[value=y]').checked = true;
        fill(saved);
        expect($$('input').map((box) => box.checked)).toEqual([true, false, true]);
    });

    it('restores two multi-selects sharing a name', () => {
        const html = '<select name="m" multiple><option>a</option><option>b</option></select>'.repeat(2);
        render(html);
        $$('option')[0].selected = true;
        $$('option')[3].selected = true;
        const saved = save();

        render(html);
        fill(saved);
        expect($$('option').map((option) => option.selected)).toEqual([true, false, false, true]);
    });

    it('restores radios that share their name with a text field', () => {
        const html = '<input type="radio" name="c" value="red"><input type="radio" name="c" value="other"><input type="text" name="c">';
        render(html);
        $('[value=other]').checked = true;
        $('[type=text]').value = 'teal';
        const saved = save();

        render(html);
        fill(saved);
        expect($('[value=red]').checked).toBe(false);
        expect($('[value=other]').checked).toBe(true);
        expect($('[type=text]').value).toBe('teal');
    });

    it('handles fields named like Object.prototype members', () => {
        render('<input name="constructor" value="ACME"><input name="toString">');
        const saved = save();
        expect(saved).toEqual({ constructor: 'ACME' });

        render('<input name="constructor"><input name="toString" value="keep"><input name="__proto__" value="keep">');
        fill(saved);
        expect($$('input').map((field) => field.value)).toEqual(['ACME', 'keep', 'keep']);
    });
});

describe('serializeForm()', () => {
    it('skips empty, hidden, button, file and unidentified fields without logging', () => {
        const error = vi.spyOn(console, 'error');
        render(`<input name="empty"><input type="radio" name="r" value="unchecked"><input value="no key">
            <input type="hidden" name="h" value="1"><input type="submit" name="s" value="1">
            <input type="image" name="i" value="1"><input type="button" name="b" value="1">
            <input type="reset" name="x" value="1"><button name="bb" value="1">Go</button>
            <input type="file" name="f"><input name="kept" value="1">`);
        // Browsers report a fake path for a chosen file
        Object.defineProperty($('[name=f]'), 'value', { value: 'C:\\fakepath\\cv.pdf' });

        expect(save()).toEqual({ kept: '1' });
        expect(error).not.toHaveBeenCalled();
    });

    it('only drops keys that start with two underscores', () => {
        render('<input name="__VIEWSTATE" value="1"><input name="user__email" value="a@b.co"><input name="_x" value="2">');
        expect(save()).toEqual({ user__email: 'a@b.co', _x: '2' });
    });

    it('prefers the id over the name', () => {
        render('<input id="the-id" name="the-name" value="1">');
        expect(save()).toEqual({ 'the-id': '1' });
    });

    it('keeps the choice of each form when separate forms reuse a radio name', () => {
        const form = '<form><input type="radio" name="r" value="a"><input type="radio" name="r" value="b"></form>';
        render(form + form);
        const radios = [...document.querySelectorAll('input')];
        radios[0].checked = radios[3].checked = true;
        const saved = save();
        radios[1].checked = radios[2].checked = true;
        fill(saved);
        expect(radios.map((radio) => radio.checked)).toEqual([true, false, false, true]);
    });

    it('saves checkboxes and radios with generated keys such as __BVID__12', () => {
        render('<input type="checkbox" id="__BVID__12" checked><input type="radio" name="__r" value="x" checked>');
        expect(save()).toEqual({ __BVID__12: 'true', __r: 'x' });
    });
});

describe('fillFields()', () => {
    it('fills sets saved in the old format', () => {
        render(`<input name="name"><input type="checkbox" name="yes"><input type="checkbox" name="no" checked>
            <input type="checkbox" name="byValue" value="blue">
            <input type="radio" name="r" value="1"><input type="radio" name="r" value="2">
            <select name="m" multiple><option>a</option><option>b</option><option>c</option></select>
            <input name="dup" class="dup"><input name="dup" class="dup">`);
        fill({ name: 'Ann', yes: 'true', no: 'false', byValue: 'blue', r: '2', m: ['a', 'c'], dup: 'a,b' });

        expect($('[name=name]').value).toBe('Ann');
        expect($('[name=yes]').checked).toBe(true);
        expect($('[name=no]').checked).toBe(false);
        expect($('[name=byValue]').checked).toBe(true);
        expect($$('[name=r]').map((radio) => radio.checked)).toEqual([false, true]);
        expect($$('option').map((option) => option.selected)).toEqual([true, false, true]);
        expect($$('.dup').map((field) => field.value)).toEqual(['a,b', 'a,b']);
    });

    it('unchecks a checkbox saved as "false" even if its value attribute is "false"', () => {
        render('<input type="checkbox" name="c" value="false" checked>');
        fill({ c: 'false' });
        expect($('input').checked).toBe(false);
    });

    it('uses the first entry when a group has shrunk to one field', () => {
        render('<input name="phone">');
        fill({ phone: ['1', '2'] });
        expect($('input').value).toBe('1');
    });

    it('leaves extra fields alone when a group has grown', () => {
        render('<input name="p"><input name="p"><input name="p" value="keep">');
        fill({ p: ['1', '2'] });
        expect($$('input').map((field) => field.value)).toEqual(['1', '2', 'keep']);
    });

    it.each([
        ['text input', '<input name="f">', 'x'],
        ['textarea', '<textarea name="f"></textarea>', 'x'],
        ['time input', '<input type="time" name="f">', '10:30'],
        ['select', '<select name="f"><option>a</option><option>x</option></select>', 'x'],
        ['multi-select', '<select name="f" multiple><option>a</option><option>x</option></select>', ['x']],
    ])('fires input, change and blur on a filled %s', (_label, html, value) => {
        render(html);
        const events = recordEvents($('[name=f]'));
        fill({ f: value });
        expect(events).toEqual(['input', 'change', 'blur']);
    });

    it('skips a single select when the saved option does not exist', () => {
        render('<select name="country"><option value="us">US</option><option value="de" selected>DE</option></select>');
        const select = $('[name=country]');
        const events = recordEvents(select);
        fill({ country: 'fr' });
        expect(select.value).toBe('de');
        expect(select.selectedIndex).toBe(1);
        expect(events).toEqual([]);
    });

    it('fires no events on fields without a saved value', () => {
        render(`<input name="a"><textarea name="b"></textarea><select name="c"><option>1</option></select>
            <input type="checkbox" name="d"><input name="g"><input name="g">`);
        const events = $$('[name]').map(recordEvents);
        fill({ other: 'x', g: [null, 'x'] });
        expect(events).toEqual([[], [], [], [], [], ['input', 'change', 'blur']]);
    });

    it.each(['checkbox', 'radio'])('clicks a %s only when its state has to change', (type) => {
        render(`<input type="${type}" name="f" value="v">`);
        const events = recordEvents($('input'));

        fill({ f: 'v' });
        expect($('input').checked).toBe(true);
        expect(events).toEqual(['click', 'input', 'change']);

        fill({ f: 'v' });
        expect(events).toHaveLength(3);
    });

    it('skips disabled and readonly fields without shifting the rest of their group', () => {
        render(`<input name="ip" value="10.0.0.1" readonly><textarea name="note" readonly>keep</textarea>
            <input name="g" value="keep" disabled><input name="g" value="keep" readonly><input name="g">`);
        const events = $$('[name]').map(recordEvents);
        fill({ ip: '10.9.9.9', note: 'new', g: ['1', '2', '3'] });
        expect($$('[name]').map((field) => field.value)).toEqual(['10.0.0.1', 'keep', 'keep', 'keep', '3']);
        expect(events.slice(0, 4)).toEqual([[], [], [], []]);
    });

    it('still saves readonly fields', () => {
        render('<input name="ip" value="10.0.0.1" readonly>');
        expect(save()).toEqual({ ip: '10.0.0.1' });
    });

    it('fills the remaining fields when one of them throws', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        render('<input name="a"><input name="bad"><input name="z">');
        Object.defineProperty($('[name=bad]'), 'value', { set() { throw new Error('nope'); } });
        fill({ a: '1', bad: '2', z: '3' });
        expect($('[name=a]').value).toBe('1');
        expect($('[name=z]').value).toBe('3');
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('bad'));
    });

    it('fills in document order so dependent fields see earlier ones', () => {
        render(`<input name="g"><select name="country"><option></option><option>de</option></select>
            <select name="state"></select><input name="g">`);
        $('[name=country]').addEventListener('change', () => {
            $('[name=state]').innerHTML = '<option>--</option><option>bavaria</option>';
        });
        const order = [];
        document.body.onchange = (event) => order.push(event.target);
        fill({ state: 'bavaria', country: 'de', g: ['1', '2'] });
        document.body.onchange = null;
        expect($('[name=state]').value).toBe('bavaria');
        expect(order).toEqual($$('[name]'));
    });
});

describe('replaceParameters()', () => {
    it.each([
        ['{randomNumber:5}', /^\d{5}$/],
        ['{randomNumber:2:4}', /^\d{2,4}$/],
        ['{randomAlpha:4:4}', /^[A-Za-z]{4}$/],
        ['{randomAlphanumeric:3:8}', /^[A-Za-z0-9]{3,8}$/],
        ['a{randomNumber:2:2}-{randomAlpha:3:3}z', /^a\d{2}-[A-Za-z]{3}z$/],
        ['{randomNumber:6:2}', /^\d{2,6}$/],
    ])('expands %s', (value, expected) => {
        expect(replaceParameters(value)).toMatch(expected);
    });

    it.each([
        'hello', '{unknownFunc:3:3}', '{name}', '{randomNumber}', '{randomNumber:x}', '{randomNumber:2:x}',
        '{randomnumber:3}', '{constructor:3}', '{"json": {"a":1}}',
    ])('leaves %s unchanged', (value) => {
        expect(replaceParameters(value)).toBe(value);
    });

    it('expands strings inside arrays and passes other values through', () => {
        const result = replaceParameters(['{randomNumber:3}', null, ['{randomAlpha:2}', 'x']]);
        expect(result).toEqual([expect.stringMatching(/^\d{3}$/), null, [expect.stringMatching(/^[A-Za-z]{2}$/), 'x']]);
        expect(replaceParameters(7)).toBe(7);
    });

    it('caps the generated length', () => {
        expect(replaceParameters('{randomNumber:999999999}')).toHaveLength(MAX_RANDOM_LENGTH);
        expect(replaceParameters('{randomNumber:999999998:999999999}')).toHaveLength(MAX_RANDOM_LENGTH);
    });
});

describe('randomString()', () => {
    it('gives every length in the range an equal share', () => {
        const random = vi.spyOn(Math, 'random');
        const counts = {};
        for (let i = 0; i < 300; i++) {
            random.mockReturnValue(0).mockReturnValueOnce(i / 300);
            const { length } = randomString('abc', 1, 3);
            counts[length] = (counts[length] || 0) + 1;
        }
        expect(counts).toEqual({ 1: 100, 2: 100, 3: 100 });
    });
});
