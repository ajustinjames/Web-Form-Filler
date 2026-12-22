import { createChromeMock } from './chrome-mock.js';

// Provide a default chrome mock for all tests
globalThis.chrome = createChromeMock();
