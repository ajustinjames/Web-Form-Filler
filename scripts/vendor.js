// Copies the styles and fonts of the popup from node_modules to vendor/, because the
// extension has no build step. Run "npm run vendor" after updating one of these packages.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const tokens = 'node_modules/@ajustinjames/hardline-tokens';
const inter = 'node_modules/@fontsource-variable/inter';
const mono = 'node_modules/@fontsource-variable/jetbrains-mono';

export const VENDORED_FILES = {
    'vendor/hardline/tokens.css': `${tokens}/dist/web/tokens.css`,
    'vendor/hardline/tokens-dark.css': `${tokens}/dist/web/tokens-dark.css`,
    'vendor/hardline/LICENSE': `${tokens}/LICENSE`,
    'vendor/inter/inter-latin.woff2': `${inter}/files/inter-latin-wght-normal.woff2`,
    'vendor/inter/LICENSE': `${inter}/LICENSE`,
    'vendor/jetbrains-mono/jetbrains-mono-latin.woff2': `${mono}/files/jetbrains-mono-latin-wght-normal.woff2`,
    'vendor/jetbrains-mono/LICENSE': `${mono}/LICENSE`,
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const root = fileURLToPath(new URL('..', import.meta.url));

    for (const [target, source] of Object.entries(VENDORED_FILES)) {
        mkdirSync(dirname(resolve(root, target)), { recursive: true });
        copyFileSync(resolve(root, source), resolve(root, target));
    }
}
