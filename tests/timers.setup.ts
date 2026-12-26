import { vi } from 'vitest';

// Vitest replaces globals, not Electron/Node's imported timer module. Forward
// these calls to that same clock so timeout and pacing tests control both APIs.
vi.mock('node:timers', () => ({ default: {
  setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
  clearTimeout: (...args: Parameters<typeof clearTimeout>) => clearTimeout(...args),
} }));
