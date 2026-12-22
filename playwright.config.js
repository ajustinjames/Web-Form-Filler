import { defineConfig } from '@playwright/test';

// Both projects load the real unpacked extension; see tests/e2e/fixtures.js
// for the CHROMIUM_PATH and EXTENSION_PATH overrides.
export default defineConfig({
    // One browser at a time: each test launches its own Chromium with a fresh profile
    workers: 1,
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    timeout: 20_000,
    globalTimeout: 180_000,
    expect: { timeout: 5_000 },
    reporter: 'list',
    projects: [
        { name: 'e2e', testDir: 'tests/e2e' },
        // Writes the Chrome Web Store pictures to store/
        { name: 'store', testDir: 'tests/store', use: { deviceScaleFactor: 2 } },
    ],
});
