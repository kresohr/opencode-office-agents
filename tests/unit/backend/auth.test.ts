// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBasicAuthHeader, withAuth } from '../../../electron/lib/auth';

function decode(header: string): string {
  expect(header.startsWith('Basic ')).toBe(true);
  return Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
}

describe('buildBasicAuthHeader', () => {
  it('returns undefined when there is no password', () => {
    expect(buildBasicAuthHeader('user', undefined)).toBeUndefined();
    expect(buildBasicAuthHeader('user', '')).toBeUndefined();
  });

  it('encodes username and password as base64 user:pass', () => {
    const header = buildBasicAuthHeader('alice', 's3cret');
    expect(header).toBe(`Basic ${Buffer.from('alice:s3cret').toString('base64')}`);
    expect(decode(header as string)).toBe('alice:s3cret');
  });

  it('defaults an empty username to opencode', () => {
    const header = buildBasicAuthHeader('', 'pw');
    expect(decode(header as string)).toBe('opencode:pw');
  });

  it('handles a password containing a colon', () => {
    const header = buildBasicAuthHeader('user', 'p:a:ss');
    expect(decode(header as string)).toBe('user:p:a:ss');
  });

  it('handles unicode credentials', () => {
    const header = buildBasicAuthHeader('üser', 'pässwörd✓');
    expect(decode(header as string)).toBe('üser:pässwörd✓');
  });
});

describe('withAuth', () => {
  const header = `Basic ${Buffer.from('user:pass').toString('base64')}`;

  it('returns only the extra headers when no auth header', () => {
    expect(withAuth(undefined, { Accept: 'application/json' })).toEqual({ Accept: 'application/json' });
  });

  it('returns an empty object when nothing is supplied', () => {
    expect(withAuth(undefined)).toEqual({});
  });

  it('merges the auth header into extra headers', () => {
    expect(withAuth(header, { Accept: 'application/json', 'Cache-Control': 'no-cache' })).toEqual({
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Authorization: header,
    });
  });

  it('lets the auth header win over a provided Authorization entry', () => {
    expect(withAuth(header, { Authorization: 'Basic other' })).toEqual({ Authorization: header });
  });

  it('does not log credentials', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    const built = buildBasicAuthHeader('user', 'pass');
    withAuth(built, { Accept: 'application/json' });

    expect(log).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
