import { test as base, expect } from '@playwright/test';
import { createSetup, destroySetup, launchOffice, type Launched } from './harness';

/**
 * Each test gets a fresh HOME, two seeded workspaces and a managed mock
 * OpenCode server. The Electron app is fully real; only the OpenCode backend
 * is a deterministic double.
 */
export const test = base.extend<{ office: Launched }>({
  office: async ({}, use) => {
    const setup = createSetup();
    let launched: Launched | null = null;
    try {
      launched = await launchOffice(setup);
      await use(launched);
    } finally {
      if (launched) {
        await launched.app.close().catch(() => {});
      }
      destroySetup(setup);
    }
  },
});

export { expect };
