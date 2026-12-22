// Builds the release zip and works out release version numbers.
//   node scripts/release.js next-version <major|minor|patch>
//   node scripts/release.js package [version]
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TAG_PATTERN = /^v(\d+)\.(\d+)\.(\d+)$/;

// Content scripts are parsed in every page the user opens, so they have to stay small
export const MAX_CONTENT_SCRIPT_BYTES = 30 * 1024;

export function nextVersion(existingTags, bump) {
    const index = ['major', 'minor', 'patch'].indexOf(bump);
    if (index === -1) throw new Error(`Invalid bump "${bump}": expected major, minor or patch`);

    const versions = existingTags
        .map((tag) => TAG_PATTERN.exec(tag.trim()))
        .filter(Boolean)
        .map((match) => match.slice(1).map(Number))
        .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

    const highest = versions.at(-1) ?? [0, 0, 0];
    return highest.map((part, i) => (i < index ? part : i === index ? part + 1 : 0)).join('.');
}

// Chrome accepts one to four dot-separated integers, each at most 65535.
export function validateVersion(version) {
    if (typeof version !== 'string' || !/^\d+(\.\d+){0,3}$/.test(version) ||
        version.split('.').some((part) => Number(part) > 65535)) {
        throw new Error(`Invalid extension version: ${JSON.stringify(version)}`);
    }
}

function walk(root, dir) {
    if (!existsSync(join(root, dir))) return [];

    return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'tests') return [];
        const path = posix.join(dir, entry.name);
        if (entry.isDirectory()) return walk(root, path);
        return entry.isFile() ? [path] : [];
    });
}

// Paths, relative to root, of everything that ships in the extension.
export function collectExtensionFiles(root) {
    const topLevel = ['manifest.json', 'popup.html', 'popup.css']
        .filter((file) => existsSync(join(root, file)));
    // Only .js: javascripts/package.json exists for the tests and must not ship
    const scripts = walk(root, 'javascripts')
        .filter((file) => posix.dirname(file) === 'javascripts' && file.endsWith('.js'));

    return [...topLevel, ...scripts, ...walk(root, 'images'), ...walk(root, 'vendor')].sort();
}

function manifestReferences(manifest) {
    const icons = (value) => (typeof value === 'string' ? [value] : Object.values(value ?? {}));

    return [
        ...icons(manifest.icons),
        ...icons(manifest.action?.default_icon),
        manifest.action?.default_popup,
        manifest.background?.service_worker,
        ...(manifest.content_scripts ?? []).flatMap((script) => [...(script.js ?? []), ...(script.css ?? [])]),
    ].filter(Boolean);
}

// Resolves a reference found in the file `from` to a path relative to the package root.
function resolveReference(from, reference) {
    const path = reference.split(/[?#]/)[0];
    return path.startsWith('/')
        ? posix.normalize(path.slice(1))
        : posix.join(posix.dirname(from), path);
}

function htmlReferences(html) {
    // Comments are matched first, so that attributes inside them are skipped
    const matches = html.matchAll(/<!--[\s\S]*?-->|\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi);

    // Anything with a scheme (https:, data:, mailto:), "//host" or "#anchor" is not a packaged file
    return [...matches]
        .map((match) => match[1] ?? match[2])
        .filter((value) => value && !/^([a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(value));
}

function cssReferences(css) {
    return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/url\(\s*["']?([^"')]+)/g)]
        .map((match) => match[1])
        .filter((value) => !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value));
}

function importScriptsReferences(source) {
    const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

    return [...code.matchAll(/\bimportScripts\s*\(([^)]*)\)/g)]
        .flatMap((call) => [...call[1].matchAll(/['"`]([^'"`]+)['"`]/g)])
        .map((match) => match[1]);
}

// Checks a staged package directory; throws if Chrome would reject or break on it.
export function validatePackage(dir) {
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    validateVersion(manifest.version);

    const references = manifestReferences(manifest)
        .map((reference) => ['manifest.json', resolveReference('manifest.json', reference)]);

    const addFrom = (file, extract) => {
        if (!file || !existsSync(join(dir, file))) return; // reported as missing below
        for (const reference of extract(readFileSync(join(dir, file), 'utf8'))) {
            references.push([file, resolveReference(file, reference)]);
        }
    };
    addFrom('popup.html', htmlReferences);
    addFrom('popup.css', cssReferences);
    addFrom(manifest.background?.service_worker, importScriptsReferences);

    const missing = references.filter(([, path]) =>
        path.startsWith('..') || !existsSync(join(dir, path)) || !statSync(join(dir, path)).isFile());

    if (missing.length) {
        throw new Error('Referenced files missing from the package:\n' +
            missing.map(([from, path]) => `  ${path} (referenced by ${from})`).join('\n'));
    }

    const contentScripts = new Set((manifest.content_scripts ?? [])
        .flatMap((script) => script.js ?? [])
        .map((reference) => resolveReference('manifest.json', reference)));
    const bytes = [...contentScripts].reduce((total, path) => total + statSync(join(dir, path)).size, 0);

    if (bytes > MAX_CONTENT_SCRIPT_BYTES) {
        throw new Error(`Content scripts total ${bytes} bytes, over the limit of ${MAX_CONTENT_SCRIPT_BYTES}. ` +
            'These files load on every page the user visits, so keep them small.');
    }
}

// Stages, validates and zips the extension. The manifest under root is never modified.
export function packageExtension({ root, outDir = join(root, 'dist'), version }) {
    const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
    const target = version ?? manifest.version;
    validateVersion(target);

    const stage = join(outDir, 'stage');
    rmSync(stage, { recursive: true, force: true });

    for (const file of collectExtensionFiles(root)) {
        mkdirSync(join(stage, dirname(file)), { recursive: true });
        copyFileSync(join(root, file), join(stage, file));
    }
    writeFileSync(join(stage, 'manifest.json'), JSON.stringify({ ...manifest, version: target }, null, 2) + '\n');
    validatePackage(stage);

    // zip adds to an existing archive, so start from nothing
    const zipPath = resolve(outDir, `web-form-filler-${target}.zip`);
    rmSync(zipPath, { force: true });
    execFileSync('zip', ['-q', '-r', '-X', zipPath, '.'], { cwd: stage });

    const packaged = JSON.parse(execFileSync('unzip', ['-p', zipPath, 'manifest.json'], { encoding: 'utf8' }));
    if (packaged.version !== target) {
        throw new Error(`Zip manifest has version ${JSON.stringify(packaged.version)}, expected ${target}`);
    }

    return zipPath;
}

function main([command, argument]) {
    const root = fileURLToPath(new URL('..', import.meta.url));

    if (command === 'next-version') {
        const tags = execFileSync('git', ['tag', '--list'], { cwd: root, encoding: 'utf8' }).split('\n');
        console.log(nextVersion(tags, argument));
    } else if (command === 'package') {
        console.log(packageExtension({ root, version: argument }));
    } else {
        throw new Error('Usage: release.js next-version <major|minor|patch> | package [version]');
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        main(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
