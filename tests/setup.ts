import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  if (typeof document !== 'undefined') cleanup();
  if (typeof localStorage !== 'undefined') localStorage.clear();
});

// jsdom lacks these browser APIs used by the office canvas / layout effects.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver || (ResizeObserverStub as unknown as typeof ResizeObserver);

if (!globalThis.requestAnimationFrame) {
  // @ts-expect-error test shim
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16);
  globalThis.cancelAnimationFrame = (id: number) => clearTimeout(id);
}

if (!globalThis.matchMedia) {
  // @ts-expect-error test shim
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });
}

// Canvas 2D context: a call-recording no-op proxy so draw loops don't crash.
// Guarded so this file is also safe in the `node` test environment.
const ctxStub: Record<string, unknown> = new Proxy(
  {},
  {
    get: (_target, prop) => {
      if (prop === 'canvas') return undefined;
      return () => undefined;
    },
    set: () => true,
  },
);
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => ctxStub) as unknown as HTMLCanvasElement['getContext'];
}
