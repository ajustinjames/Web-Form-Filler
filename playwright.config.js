import { defineConfig } from '@playwright/test';

// End-to-end tests load the real unpacked extension; see tests/e2e/fixtures.js
// for the CHROMIUM_PATH and EXTENSION_PATH overrides.
export default defineConfig({
    testDir: 'tests/e2e',
    // One browser at a time: each test launches its own Chromium with a fresh profile
    workers: 1,
    fullyParallel: false,
    forbidOnly: Boolean(process.env.CI),
    timeout: 20_000,
    globalTimeout: 180_000,
    expect: { timeout: 5_000 },
    reporter: 'list',
});
