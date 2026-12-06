/**
 * model-hub 登录链路集成测试（2026-12-07）。
 *
 * 复用 GitHub/Gitee 那套平台无关的 registerOAuthFlow：这里只证明第三个平台
 * 真的挂上了路由、能建账号、能发会话，以及未配置时如实 501。
 * 协议细节（authorize URL / token 交换）由 hub-auth.test.ts 覆盖。
 */
import { describe, expect, it } from 'vitest';
import { createStorage } from '@jobagent/storage';
import { createApp } from './index.js';
import { FakeAuthProvider } from './fake-auth.js';
import type { OAuthProfile } from './auth-provider.js';
import { loadAuthConfig } from './auth-config.js';

const MICHAEL: OAuthProfile = {
  platform: 'model-hub',
  providerAccountId: 'usr_0798655eaacc58559542a710befa9d8d',
  login: 'michael@example.com',
  name: 'Michael',
  email: 'michael@example.com',
  avatarUrl: null,
};

function extractCookies(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  const headers =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') ?? ''];
  for (const sc of headers) {
    const pair = sc.split(';')[0] ?? '';
    const eq = pair.indexOf('=');
    if (eq > 0) out[pair.slice(0, eq).trim()] = decodeURIComponent(pair.slice(eq + 1));
  }
  return out;
}

async function freshRepos() {
  return createStorage({ sqlitePath: ':memory:' });
}

describe('model-hub OAuth login', () => {
  it('returns 501 when the hub provider is not configured', async () => {
    const app = await createApp({
      repos: await freshRepos(),
      authConfig: loadAuthConfig({}),
      hubAuthProvider: null,
    });
    const res = await app.request('/auth/model-hub/login');
    expect(res.status).toBe(501);
    expect(((await res.json()) as { code: string }).code).toBe('AUTH_NOT_CONFIGURED');
  });

  it('completes the flow and stores the hub identity as an account', async () => {
    const repos = await freshRepos();
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      hubAuthProvider: new FakeAuthProvider(MICHAEL, undefined, 'model-hub'),
    });

    const loginRes = await app.request('/auth/model-hub/login');
    expect(loginRes.status).toBe(302);
    const state = extractCookies(loginRes).jobagent_oauth_state;
    expect(state).toBeTruthy();

    const callbackRes = await app.request(
      `/auth/model-hub/callback?state=${encodeURIComponent(state!)}&code=fake-code`,
      { headers: { Cookie: `jobagent_oauth_state=${state}` } },
    );
    expect(callbackRes.status).toBe(302);
    const session = extractCookies(callbackRes).jobagent_session;
    expect(session).toBeTruthy();

    const meRes = await app.request('/auth/me', {
      headers: { Cookie: `jobagent_session=${session}` },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as Record<string, unknown>;
    expect(me.kind).toBe('user');
    expect(me.platform).toBe('model-hub');
    expect(me.login).toBe('michael@example.com');
    expect(me).not.toHaveProperty('email');

    const account = await repos.accounts.getByProvider(
      'model-hub',
      'usr_0798655eaacc58559542a710befa9d8d',
    );
    expect(account?.login).toBe('michael@example.com');
    expect(account?.email).toBe('michael@example.com');
  });

  it('maps an exchange failure to 502 rather than a crash', async () => {
    const repos = await freshRepos();
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      hubAuthProvider: new FakeAuthProvider(null, 'hub is down', 'model-hub'),
    });
    const loginRes = await app.request('/auth/model-hub/login');
    const state = extractCookies(loginRes).jobagent_oauth_state!;
    const res = await app.request(
      `/auth/model-hub/callback?state=${encodeURIComponent(state)}&code=fake-code`,
      { headers: { Cookie: `jobagent_oauth_state=${state}` } },
    );
    expect(res.status).toBe(502);
  });

  it('advertises the hub provider alongside the other two', async () => {
    const app = await createApp({
      repos: await freshRepos(),
      authConfig: loadAuthConfig({}),
      githubAuthProvider: null,
      giteeAuthProvider: null,
      hubAuthProvider: new FakeAuthProvider(MICHAEL, undefined, 'model-hub'),
    });
    const res = await app.request('/auth/providers');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      github: { configured: false },
      gitee: { configured: false },
      'model-hub': { configured: true },
    });
  });
});
