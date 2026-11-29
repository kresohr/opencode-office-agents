// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { pushRecent } from '../../../electron/lib/recent';

describe('pushRecent', () => {
  it('adds new entries to the front', () => {
    expect(pushRecent(['/a', '/b'], '/c')).toEqual(['/c', '/a', '/b']);
  });

  it('moves an existing entry to the front without duplicating it', () => {
    expect(pushRecent(['/a', '/b', '/c'], '/b')).toEqual(['/b', '/a', '/c']);
  });

  it('caps the list at five entries', () => {
    expect(pushRecent(['/a', '/b', '/c', '/d', '/e'], '/f')).toEqual(['/f', '/a', '/b', '/c', '/d']);
    expect(pushRecent(['/a', '/b', '/c', '/d', '/e'], '/c')).toEqual(['/c', '/a', '/b', '/d', '/e']);
  });

  it('ignores empty directories and never mutates the input', () => {
    const input = ['/a'];
    expect(pushRecent(input, '')).toEqual(['/a']);
    expect(input).toEqual(['/a']);
  });
});
