import { describe, expect, it } from 'vitest';
import {
  buildContentSecurityPolicy,
  isAllowedNavigation,
  isTrustedDevServerUrl,
  isTrustedSender,
  isUsageProvider,
  sanitizeDetail,
  USAGE_PROVIDERS,
} from '../../electron/lib/security';

describe('isTrustedDevServerUrl', () => {
  it('accepts loopback Vite dev URLs', () => {
    expect(isTrustedDevServerUrl('http://localhost:5173/')).toBe(true);
    expect(isTrustedDevServerUrl('http://127.0.0.1:5173/')).toBe(true);
    expect(isTrustedDevServerUrl('https://localhost/')).toBe(true);
    expect(isTrustedDevServerUrl('http://localhost:3000/index.html')).toBe(true);
  });

  it('rejects non-loopback, non-http and look-alike hosts', () => {
    expect(isTrustedDevServerUrl('http://evil.example/')).toBe(false);
    expect(isTrustedDevServerUrl('http://localhost.evil.example/')).toBe(false);
    expect(isTrustedDevServerUrl('http://127.0.0.1.evil.example/')).toBe(false);
    expect(isTrustedDevServerUrl('ftp://localhost:5173/')).toBe(false);
    expect(isTrustedDevServerUrl('file:///tmp/index.html')).toBe(false);
    expect(isTrustedDevServerUrl('http://localhost:5173')).toBe(false);
    expect(isTrustedDevServerUrl('')).toBe(false);
    expect(isTrustedDevServerUrl(null)).toBe(false);
    expect(isTrustedDevServerUrl(42)).toBe(false);
  });
});

describe('isAllowedNavigation', () => {
  const allow = {
    fileUrl: 'file:///app/dist/index.html',
    devOrigin: 'http://localhost:5173',
  };

  it('allows the app file document (including hash/query)', () => {
    expect(isAllowedNavigation('file:///app/dist/index.html', allow)).toBe(true);
    expect(isAllowedNavigation('file:///app/dist/index.html#/session', allow)).toBe(true);
    expect(isAllowedNavigation('file:///app/dist/index.html?x=1', allow)).toBe(true);
  });

  it('rejects other file paths', () => {
    expect(isAllowedNavigation('file:///app/dist/other.html', allow)).toBe(false);
    expect(isAllowedNavigation('file:///etc/passwd', allow)).toBe(false);
  });

  it('allows only the exact dev origin', () => {
    expect(isAllowedNavigation('http://localhost:5173/', allow)).toBe(true);
    expect(isAllowedNavigation('http://localhost:5173/index.html', allow)).toBe(true);
    expect(isAllowedNavigation('http://localhost:5174/', allow)).toBe(false);
    expect(isAllowedNavigation('http://127.0.0.1:5173/', allow)).toBe(false);
  });

  it('rejects external and dangerous schemes', () => {
    expect(isAllowedNavigation('https://evil.example/', allow)).toBe(false);
    expect(isAllowedNavigation('javascript:alert(1)', allow)).toBe(false);
    expect(isAllowedNavigation('data:text/html,hi', allow)).toBe(false);
    expect(isAllowedNavigation('not a url', allow)).toBe(false);
    expect(isAllowedNavigation(null, allow)).toBe(false);
  });

  it('denies everything when the allowlist is empty', () => {
    expect(isAllowedNavigation('file:///app/dist/index.html', {})).toBe(false);
    expect(isAllowedNavigation('http://localhost:5173/', {})).toBe(false);
  });
});

describe('isTrustedSender', () => {
  it('accepts the app webContents main frame', () => {
    expect(
      isTrustedSender({
        senderId: 1,
        expectedSenderId: 1,
        mainFrameId: 10,
        expectedMainFrameId: 10,
      }),
    ).toBe(true);
  });

  it('rejects a different webContents', () => {
    expect(
      isTrustedSender({
        senderId: 2,
        expectedSenderId: 1,
        mainFrameId: 10,
        expectedMainFrameId: 10,
      }),
    ).toBe(false);
  });

  it('rejects a subframe (frame id mismatch)', () => {
    expect(
      isTrustedSender({
        senderId: 1,
        expectedSenderId: 1,
        mainFrameId: 11,
        expectedMainFrameId: 10,
      }),
    ).toBe(false);
  });

  it('rejects missing ids', () => {
    expect(
      isTrustedSender({
        senderId: null,
        expectedSenderId: 1,
        mainFrameId: 10,
        expectedMainFrameId: 10,
      }),
    ).toBe(false);
    expect(
      isTrustedSender({
        senderId: 1,
        expectedSenderId: null,
        mainFrameId: 10,
        expectedMainFrameId: 10,
      }),
    ).toBe(false);
    expect(
      isTrustedSender({
        senderId: 1,
        expectedSenderId: 1,
        mainFrameId: null,
        expectedMainFrameId: 10,
      }),
    ).toBe(false);
  });
});

describe('isUsageProvider', () => {
  it('accepts exactly the supported providers', () => {
    for (const provider of USAGE_PROVIDERS) {
      expect(isUsageProvider(provider)).toBe(true);
    }
    expect(USAGE_PROVIDERS).toEqual(['opencode', 'opencode-go', 'opencode-zen']);
  });

  it('rejects unknown values', () => {
    expect(isUsageProvider('opencode-enterprise')).toBe(false);
    expect(isUsageProvider('OPENCODE')).toBe(false);
    expect(isUsageProvider('')).toBe(false);
    expect(isUsageProvider(undefined)).toBe(false);
    expect(isUsageProvider(null)).toBe(false);
    expect(isUsageProvider(1)).toBe(false);
  });
});

describe('sanitizeDetail', () => {
  it('strips control characters and collapses whitespace', () => {
    expect(sanitizeDetail('bad\u0000\u001b[31mthing')).toBe('bad [31mthing');
    expect(sanitizeDetail('line one\n\tline two')).toBe('line one line two');
    expect(sanitizeDetail('  padded  ')).toBe('padded');
  });

  it('truncates to the default and explicit limits', () => {
    expect(sanitizeDetail('x'.repeat(500))).toHaveLength(200);
    expect(sanitizeDetail('abcdef', 3)).toBe('abc');
    expect(sanitizeDetail('abcdef', 0)).toHaveLength(6);
  });

  it('handles non-string values safely', () => {
    expect(sanitizeDetail(undefined)).toBe('');
    expect(sanitizeDetail(null)).toBe('');
    expect(sanitizeDetail(42)).toBe('42');
  });
});

describe('buildContentSecurityPolicy', () => {
  it('keeps the production policy strict', () => {
    const csp = buildContentSecurityPolicy(false);
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self';");
    expect(csp).toContain("frame-ancestors 'none';");
    expect(csp).not.toContain('ws://');
  });

  it('adds only the Vite HMR sources in development', () => {
    const csp = buildContentSecurityPolicy(true);
    expect(csp).toContain("script-src 'self' 'unsafe-inline';");
    expect(csp).toContain('http://localhost:*');
    expect(csp).toContain('ws://127.0.0.1:*');
    expect(csp).toContain("frame-ancestors 'none';");
  });
});
