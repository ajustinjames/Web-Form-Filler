// Fixture pages, served from this machine only.
import { createServer } from 'node:http';

// Records input/change/click events as page scripts (main world) see them.
// Each element is identified by data-k, which is unique even where names are shared.
const RECORDER = `<script>
window.events = [];
for (const type of ['input', 'change', 'click']) {
    document.addEventListener(type, (event) => {
        const key = event.target.dataset.k;
        if (key) window.events.push(key + ':' + type);
    }, true);
}
</script>`;

const input = (type, id, extra = '') => `<input type="${type}" id="${id}" data-k="${id}" ${extra}>`;

const FORM = `
<form onsubmit="return false">
    ${['text', 'password', 'email', 'number', 'tel', 'url', 'search', 'date', 'time', 'month', 'week', 'color', 'range']
        .map((type) => input(type, 'f_' + type)).join('\n')}
    ${input('datetime-local', 'f_datetime')}
    <textarea id="f_textarea" data-k="f_textarea"></textarea>
    <select id="f_select" data-k="f_select">
        <option value="">-</option><option value="red">Red</option><option value="blue">Blue</option>
    </select>
    <select id="f_multi" data-k="f_multi" multiple>
        <option value="a">A</option><option value="b">B</option><option value="c">C</option>
    </select>
    <input type="checkbox" id="f_checkbox" data-k="f_checkbox">
    <input type="radio" name="size" value="s" data-k="size_s">
    <input type="radio" name="size" value="m" data-k="size_m">
    <input type="checkbox" name="topping" value="cheese" data-k="topping_cheese">
    <input type="checkbox" name="topping" value="ham" data-k="topping_ham">
    <input type="checkbox" name="topping" value="olives" data-k="topping_olives">
    <input type="text" name="tag" data-k="tag_0">
    <input type="text" name="tag" data-k="tag_1">
    <input type="text" name="user__first" data-k="user__first">
    ${input('text', 'address__line')}
    ${input('text', 'f_readonly', 'readonly')}
    ${input('text', 'f_disabled', 'disabled')}
    <input type="hidden" id="f_hidden" value="token">
    ${input('file', 'f_file')}
</form>`;

const LOGIN = `
<input type="text" id="user" data-k="user">
<button type="submit" id="other">Other</button>
<button type="submit" id="go">Go</button>
<script>
window.clicked = [];
for (const button of document.querySelectorAll('button')) {
    button.addEventListener('click', () => window.clicked.push(button.id));
}
</script>`;

// Two independent fields, so that a test can tell which set was filled
const PAIR = `
<input type="text" id="first" data-k="first">
<input type="text" id="second" data-k="second">
<input type="text" id="focus" data-k="focus">`;

const PAGES = { '/form': FORM, '/login': LOGIN, '/pair': PAIR };

export async function startServer() {
    const server = createServer((request, response) => {
        const body = PAGES[new URL(request.url, 'http://fixture').pathname];
        response.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
        response.end(`<!DOCTYPE html><meta charset="utf-8"><link rel="icon" href="data:,">${RECORDER}${body ?? 'not found'}`);
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    return {
        // The same server under two host names, which the extension must keep apart
        ip: `http://127.0.0.1:${port}`,
        localhost: `http://localhost:${port}`,
        close: () => {
            server.closeAllConnections();
            return new Promise((resolve) => server.close(resolve));
        },
    };
}
