/**
 * Networking helpers extracted from `electron/main.ts`.
 */
import { createServer } from 'node:net';

/**
 * Ask the OS for an unused TCP port on the loopback interface, then release it.
 * Identical to the previous inline `findFreePort`.
 */
export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Could not allocate a free port'));
      });
    });
  });
}

/** Promise-based delay. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
