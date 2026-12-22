// @vitest-environment node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { VENDORED_FILES } from '../scripts/vendor.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)));

describe('vendored files', () => {
    it.each(Object.entries(VENDORED_FILES))('%s matches the installed package (npm run vendor)', (target, source) => {
        expect(read(target).equals(read(source))).toBe(true);
    });
});
