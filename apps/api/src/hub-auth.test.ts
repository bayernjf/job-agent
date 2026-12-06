/**
 * HubAuthProvider 单测（2026-12-07）：mock 全局 fetch，不打真实 hub。
 * 覆盖协议要点（client_id / state / project token 认证）与失败映射。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubAuthProvider } from './hub-auth.js';
import { OAuthExchangeError } from './auth-provider.js';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function mockFetch(response: Response | (() => Response)): FetchCall[] {
  const calls: FetchCall[] = [];
  const fn = vi.fn(async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return typeof response === 'function' ? response() : response;
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const HUB = 'http://127.0.0.1:8791';

describe('HubAuthProvider.authorizeUrl', () => {
  it('sends the browser to the hub authorize endpoint with client_id and state', () => {
    const provider = new HubAuthProvider(HUB, 'job-agent', 'mh_token');
    const url = new URL(provider.authorizeUrl('state-abc', 'https://app.example/auth/model-hub/callback'));
    expect(url.origin + url.pathname).toBe(`${HUB}/auth/authorize`);
    expect(url.searchParams.get('client_id')).toBe('job-agent');
    expect(url.searchParams.get('state')).toBe('state-abc');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://app.example/auth/model-hub/callback',
    );
  });

  it('does not double the slash when the hub URL has a trailing one', () => {
    const provider = new HubAuthProvider(`${HUB}/`, 'job-agent', 'mh_token');
    expect(provider.authorizeUrl('s', 'https://app.example/cb').startsWith(`${HUB}/auth/authorize?`)).toBe(
      true,
    );
  });
});

describe('HubAuthProvider.exchangeCodeForProfile', () => {
  it('authenticates with the project token and maps the hub user', async () => {
    const calls = mockFetch(
      jsonResponse({
        access_token: 'at',
        refresh_token: 'rt',
        expires_in: 900,
        user: { id: 'usr_abc', email: 'a@b.c', display_name: 'Michael', kind: 'personal' },
        org: { id: 'org_1', slug: 'personal-x', kind: 'personal', display_name: null },
      }),
    );
    const provider = new HubAuthProvider(HUB, 'job-agent', 'mh_token');

    const profile = await provider.exchangeCodeForProfile('code-1', 'https://app.example/cb');

    expect(profile).toEqual({
      platform: 'model-hub',
      providerAccountId: 'usr_abc',
      login: 'a@b.c',
      name: 'Michael',
      email: 'a@b.c',
      avatarUrl: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${HUB}/pub/v1/auth/token`);
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe(
      'Bearer mh_token',
    );
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      code: 'code-1',
      redirect_uri: 'https://app.example/cb',
    });
  });

  it('falls back to a null display name instead of inventing one', async () => {
    mockFetch(
      jsonResponse({
        user: { id: 'usr_abc', email: 'a@b.c', display_name: null },
      }),
    );
    const profile = await new HubAuthProvider(HUB, 'job-agent', 't').exchangeCodeForProfile(
      'c',
      'https://app.example/cb',
    );
    expect(profile.name).toBeNull();
  });

  it('maps a non-2xx token endpoint to OAuthExchangeError', async () => {
    mockFetch(jsonResponse({ error: { code: 'invalid_grant' } }, 401));
    await expect(
      new HubAuthProvider(HUB, 'job-agent', 't').exchangeCodeForProfile('c', 'https://app.example/cb'),
    ).rejects.toThrow(OAuthExchangeError);
  });

  it('rejects a payload without a usable user identity', async () => {
    mockFetch(jsonResponse({ user: { id: '', email: 'a@b.c' } }));
    await expect(
      new HubAuthProvider(HUB, 'job-agent', 't').exchangeCodeForProfile('c', 'https://app.example/cb'),
    ).rejects.toThrow(/malformed user payload/);
  });

  it('rejects a payload without an email, since login has nothing else to fall back to', async () => {
    mockFetch(jsonResponse({ user: { id: 'usr_abc' } }));
    await expect(
      new HubAuthProvider(HUB, 'job-agent', 't').exchangeCodeForProfile('c', 'https://app.example/cb'),
    ).rejects.toThrow(/malformed user payload/);
  });

  it('wraps a network failure as OAuthExchangeError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    );
    await expect(
      new HubAuthProvider(HUB, 'job-agent', 't').exchangeCodeForProfile('c', 'https://app.example/cb'),
    ).rejects.toThrow(/ECONNREFUSED/);
  });
});
