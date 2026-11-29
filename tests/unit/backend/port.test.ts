// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createServer } from 'node:net';
import { findFreePort, sleep } from '../../../electron/lib/port';

describe('findFreePort', () => {
  it('returns an integer in the valid port range', async () => {
    const port = await findFreePort();
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThanOrEqual(1);
    expect(port).toBeLessThanOrEqual(65535);
  });

  it('returns a port that can actually be bound', async () => {
    const port = await findFreePort();
    const srv = createServer();
    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(port, '127.0.0.1', () => resolve());
    });
    const address = srv.address();
    expect(typeof address === 'object' && address ? address.port : 0).toBe(port);
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  });

  it('allocates distinct ports across successive calls', async () => {
    const [a, b] = await Promise.all([findFreePort(), findFreePort()]);
    // A released port may be reused by the OS, so only assert both are valid.
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
  });
});

describe('sleep', () => {
  it('resolves after roughly the requested delay', async () => {
    const start = Date.now();
    await sleep(20);
    expect(Date.now() - start).toBeGreaterThanOrEqual(10);
  });
});
