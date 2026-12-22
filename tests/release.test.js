// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    collectExtensionFiles,
    nextVersion,
    packageExtension,
    validatePackage,
    validateVersion,
} from '../scripts/release.js';

const manifest = {
    manifest_version: 3,
    name: 'Fixture',
    version: '1.0.0',
    icons: { 16: 'images/16.png' },
    action: { default_icon: 'images/16.png', default_popup: 'popup.html' },
    background: { service_worker: 'javascripts/background.js' },
    content_scripts: [{ matches: ['https://*/*'], js: ['javascripts/content.js'], css: ['content.css'] }],
};

const fixture = {
    'manifest.json': JSON.stringify(manifest),
    'popup.html': '<!-- <script src="old.js"></script> -->' +
        '<link href="popup.css" rel="stylesheet"><link href="vendor/x/b.css" rel="stylesheet">' +
        '<script src="javascripts/popup.js"></script><a href="#">x</a><a href="https://example.com/">y</a>',
    'popup.css': '/* url(old.woff2) */ @font-face { src: url("vendor/x/f.woff2") } i { mask: url("data:image/svg+xml,%3Csvg xmlns=\'x\'/%3E") }',
    'content.css': 'body {}',
    'javascripts/background.js': "// importScripts('gone.js')\nimportScripts('utils.js');",
    'javascripts/utils.js': '',
    'javascripts/content.js': '',
    'javascripts/popup.js': '',
    'javascripts/package.json': '{}',
    'images/16.png': 'png',
    'vendor/x/b.css': '',
    'vendor/x/f.woff2': '',
    'vendor/.DS_Store': '',
    'tests/a.test.js': '',
    'node_modules/dep/index.js': '',
};

// content.css is not one of the files the packager ships
const shippable = { ...manifest, content_scripts: [{ matches: ['https://*/*'], js: ['javascripts/content.js'] }] };

let root;

function write(files) {
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(join(root, dirname(file)), { recursive: true });
        writeFileSync(join(root, file), content);
    }
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'release-test-'));
    write(fixture);
});

afterEach(() => {
    rmSync(root, { recursive: true, force: true });
});

describe('nextVersion', () => {
    const history = ['v1.0.4', 'v1.0.5', 'v1.0.6', 'v2.0.0', 'v3.0.0', 'v2.0.1'];

    it('bumps from the highest tag, not the most recent one', () => {
        expect(nextVersion(history, 'major')).toBe('4.0.0');
        expect(nextVersion(history, 'minor')).toBe('3.1.0');
        expect(nextVersion(history, 'patch')).toBe('3.0.1');
    });

    it('orders numerically', () => {
        expect(nextVersion(['v9.0.0', 'v10.0.0'], 'patch')).toBe('10.0.1');
        expect(nextVersion(['v1.10.0', 'v1.9.9'], 'patch')).toBe('1.10.1');
    });

    it('ignores other tags and starts from 0.0.0 without any', () => {
        expect(nextVersion(['v1.0.0', 'v9.0.0-rc1', '8.0.0', 'nightly', ''], 'patch')).toBe('1.0.1');
        expect(nextVersion([], 'minor')).toBe('0.1.0');
    });

    it('rejects an invalid bump', () => {
        expect(() => nextVersion(history, 'huge')).toThrow('Invalid bump');
        expect(() => nextVersion(history, undefined)).toThrow('Invalid bump');
    });
});

describe('validateVersion', () => {
    it.each(['1', '3.1.0', '1.2.3.4', '65535.0.0'])('accepts %s', (version) => {
        expect(() => validateVersion(version)).not.toThrow();
    });

    it.each(['undefined', '', 'v1.0.0', '1.0.0-beta', '1.2.3.4.5', '65536.0.0', undefined])('rejects %s', (version) => {
        expect(() => validateVersion(version)).toThrow('Invalid extension version');
    });
});

describe('collectExtensionFiles', () => {
    it('includes only what ships', () => {
        expect(collectExtensionFiles(root)).toEqual([
            'images/16.png',
            'javascripts/background.js',
            'javascripts/content.js',
            'javascripts/popup.js',
            'javascripts/utils.js',
            'manifest.json',
            'popup.css',
            'popup.html',
            'vendor/x/b.css',
            'vendor/x/f.woff2',
        ]);
    });
});

describe('validatePackage', () => {
    it('accepts a complete package, ignoring comments, anchors and remote links', () => {
        expect(() => validatePackage(root)).not.toThrow();
    });

    it.each([
        ['images/16.png', 'manifest.json'],
        ['popup.html', 'manifest.json'],
        ['javascripts/background.js', 'manifest.json'],
        ['javascripts/content.js', 'manifest.json'],
        ['content.css', 'manifest.json'],
        ['popup.css', 'popup.html'],
        ['javascripts/popup.js', 'popup.html'],
        ['vendor/x/f.woff2', 'popup.css'],
        ['javascripts/utils.js', 'javascripts/background.js'],
    ])('reports missing %s', (file, referrer) => {
        rmSync(join(root, file));
        expect(() => validatePackage(root)).toThrow(`${file} (referenced by ${referrer})`);
    });

    it('rejects an invalid manifest version', () => {
        write({ 'manifest.json': JSON.stringify({ ...manifest, version: 'undefined' }) });
        expect(() => validatePackage(root)).toThrow('Invalid extension version');
    });

    it('limits the total size of the content scripts, which load on every page', () => {
        const scripts = ['javascripts/content.js', 'javascripts/utils.js'];
        write({
            'manifest.json': JSON.stringify({ ...manifest, content_scripts: [{ js: scripts, css: ['content.css'] }] }),
            'javascripts/content.js': 'x'.repeat(20 * 1024),
            'javascripts/utils.js': 'x'.repeat(10 * 1024),
        });
        expect(() => validatePackage(root)).not.toThrow();

        write({ 'javascripts/utils.js': 'x'.repeat(10 * 1024 + 1) });
        expect(() => validatePackage(root)).toThrow('load on every page');
    });
});

describe('packageExtension', () => {
    const list = (zip) => execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
        .split('\n').filter((name) => name && !name.endsWith('/')).sort();

    beforeEach(() => {
        write({ 'manifest.json': JSON.stringify(shippable) });
    });

    it('writes the version into the zipped manifest and leaves the source alone', () => {
        const zip = packageExtension({ root, outDir: join(root, 'out'), version: '3.1.0' });

        expect(zip).toBe(join(root, 'out', 'web-form-filler-3.1.0.zip'));
        const packaged = JSON.parse(execFileSync('unzip', ['-p', zip, 'manifest.json'], { encoding: 'utf8' }));
        expect(packaged.version).toBe('3.1.0');
        expect(list(zip)).toEqual(collectExtensionFiles(root));
        expect(JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).version).toBe('1.0.0');
    });

    it('defaults to the manifest version and does not keep files from an earlier zip', () => {
        write({ 'images/old.png': 'png' });
        packageExtension({ root });
        rmSync(join(root, 'images/old.png'));

        const zip = packageExtension({ root });

        expect(zip).toBe(join(root, 'dist', 'web-form-filler-1.0.0.zip'));
        expect(list(zip)).not.toContain('images/old.png');
    });

    it('refuses an invalid version', () => {
        expect(() => packageExtension({ root, version: 'undefined' })).toThrow('Invalid extension version');
    });

    it('refuses a package with a referenced file missing', () => {
        rmSync(join(root, 'javascripts/utils.js'));
        expect(() => packageExtension({ root })).toThrow('javascripts/utils.js');
    });
});
