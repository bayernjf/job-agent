import { describe, expect, it } from 'vitest';
import { loginHref, resolveLoginHref, resolveLoginProvider } from './login-href';

describe('resolveLoginProvider', () => {
  it('defaults to model-hub when unset or unknown', () => {
    expect(resolveLoginProvider(undefined)).toBe('model-hub');
    expect(resolveLoginProvider('')).toBe('model-hub');
    expect(resolveLoginProvider('   ')).toBe('model-hub');
    expect(resolveLoginProvider('google')).toBe('model-hub');
  });

  it('accepts the known providers, case and space insensitive', () => {
    expect(resolveLoginProvider('github')).toBe('github');
    expect(resolveLoginProvider(' Gitee ')).toBe('gitee');
    expect(resolveLoginProvider('MODEL-HUB')).toBe('model-hub');
  });
});

describe('resolveLoginHref', () => {
  it('builds the provider login path with an encoded return_to', () => {
    expect(resolveLoginHref('http://127.0.0.1:3000', '/zh-CN/my', 'model-hub')).toBe(
      'http://127.0.0.1:3000/auth/model-hub/login?return_to=%2Fzh-CN%2Fmy',
    );
  });

  it('keeps a relative base untouched (same-origin deployments)', () => {
    expect(resolveLoginHref('', '/en/admin', 'github')).toBe(
      '/auth/github/login?return_to=%2Fen%2Fadmin',
    );
  });

  it('falls back to model-hub when the env value is empty', () => {
    expect(resolveLoginHref('', '/en/recruit', '')).toBe(
      '/auth/model-hub/login?return_to=%2Fen%2Frecruit',
    );
  });
});

describe('loginHref', () => {
  it('reads LOGIN_PROVIDER from the runtime env', () => {
    const before = process.env.LOGIN_PROVIDER;
    try {
      process.env.LOGIN_PROVIDER = 'gitee';
      expect(loginHref('', '/zh-CN/my')).toBe('/auth/gitee/login?return_to=%2Fzh-CN%2Fmy');
      delete process.env.LOGIN_PROVIDER;
      expect(loginHref('', '/zh-CN/my')).toBe('/auth/model-hub/login?return_to=%2Fzh-CN%2Fmy');
    } finally {
      if (before === undefined) delete process.env.LOGIN_PROVIDER;
      else process.env.LOGIN_PROVIDER = before;
    }
  });
});
