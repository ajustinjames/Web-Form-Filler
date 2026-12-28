import globals from 'globals';

// Extension sources are classic scripts that share one global scope per context.
// Each block lists the globals other files provide to that context.
const sourceRules = {
    'no-unused-vars': ['error', { args: 'none', caughtErrorsIgnorePattern: '^_' }],
    'no-undef': 'error',
    'no-redeclare': ['error', { builtinGlobals: false }],
    'no-implied-eval': 'error',
    eqeqeq: 'error',
};

const extensionGlobals = { chrome: 'readonly', module: 'writable' };

const utilsGlobals = {
    getAllSets: 'readonly',
    getSetsForCurrentUrl: 'readonly',
    FILTER_BY_DOMAIN: 'readonly',
    FILTER_BY_PATH: 'readonly',
    FILTER_BY_FULL: 'readonly',
    FILTER_KEY: 'readonly',
    isSet: 'readonly',
    normalizeHotkey: 'readonly',
};

const encryptionGlobals = {
    ENCRYPTION_KEY: 'readonly',
    createKeyText: 'readonly',
    importKey: 'readonly',
    encryptSet: 'readonly',
    decryptSet: 'readonly',
};

export default [
    { ignores: ['node_modules/', 'dist/', '**/*.min.js', 'test-results/', 'playwright-report/'] },
    {
        files: ['javascripts/*.js'],
        languageOptions: {
            ecmaVersion: 2022,
            sourceType: 'script',
            globals: { ...globals.browser, ...extensionGlobals },
        },
        rules: sourceRules,
    },
    {
        files: ['javascripts/popup.js'],
        languageOptions: { globals: { ...utilsGlobals, ...encryptionGlobals } },
    },
    {
        files: ['javascripts/background.js'],
        languageOptions: { globals: { ...globals.serviceworker, ...utilsGlobals, ...encryptionGlobals } },
    },
    {
        files: ['javascripts/content_script.js'],
        languageOptions: {
            globals: {
                Mousetrap: 'readonly',
                serializeForm: 'readonly',
                fillFields: 'readonly',
                replaceParameters: 'readonly',
            },
        },
    },
    {
        files: ['tests/**/*.js', 'scripts/**/*.js', '*.config.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: { ...globals.node, ...globals.browser, ...globals.vitest, chrome: 'readonly' },
        },
        rules: sourceRules,
    },
];
