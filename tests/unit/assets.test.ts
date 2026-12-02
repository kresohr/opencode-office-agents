import { describe, expect, it } from 'vitest';
import { asset } from '../../src/lib/assets';

describe('asset', () => {
  it('prefixes public paths for the vite dev base', () => {
    expect(asset('sprites/x.png', '/')).toBe('/sprites/x.png');
    expect(asset('/sprites/x.png', '/')).toBe('/sprites/x.png');
  });

  it('produces relative URLs for the packaged file:// base', () => {
    expect(asset('assets/office.webp', './')).toBe('./assets/office.webp');
    expect(asset('/assets/office.webp', './')).toBe('./assets/office.webp');
    expect(asset('sprites/robots/robot-001.png', '.')).toBe('./sprites/robots/robot-001.png');
  });

  it('keeps nested paths and query strings intact', () => {
    expect(asset('sprites/icons/alert.png?v=2', './')).toBe('./sprites/icons/alert.png?v=2');
  });
});
