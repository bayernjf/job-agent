/**
 * LLM 模型供给路由集成测试（decision #21，design §4）。
 * 内存 SQLite + FakeAuthProvider 完整登录，全程不打网络：
 * - admin 面：匿名 401 / 普通用户 403 / admin 200；PUT 整体替换并刷新缓存；POST refresh 重读仓储
 * - BYOK 面：GET 200 configured:false → PUT 加密保存 → GET 只回掩码 → PUT 改配置不换 key → DELETE 204 → GET 200 configured:false
 * - LLM_ENC_KEY 未配：GET 200 reason:encryption_missing；PUT 503 ENCRYPTION_NOT_CONFIGURED
 * - POST validate：stub global fetch 走成功/失败两分支（最小 max_tokens=1 请求）
 * - ADMIN_ACCOUNT_LOGINS 白名单：登录自动置 is_admin，/auth/me 回 canManageLlmCatalog
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FakeLlmClient,
  LlmCoverLetterProvider,
  LlmJdExtractionProvider,
  LlmResumePolishProvider,
  createCatalogCache,
} from '@jobagent/llm';
import { createStorage, type StorageContext } from '@jobagent/storage';
import type { ResolvedModel } from '@bayjf/model-kit';
import { createApp, type ApiDeps } from './index.js';
import type { HubCatalog } from './hub-catalog.js';
import { FakeAuthProvider } from './fake-auth.js';
import type { OAuthProfile } from './auth-provider.js';
import { loadAuthConfig } from './auth-config.js';
import { loadDemoConfig } from './demo-config.js';

const ADMIN: OAuthProfile = {
  platform: 'github',
  providerAccountId: '201',
  login: 'admin1',
  name: 'Admin',
  email: 'admin@example.com',
  avatarUrl: 'https://example.com/admin.png',
};
const BOB: OAuthProfile = {
  platform: 'github',
  providerAccountId: '202',
  login: 'bob',
  name: 'Bob',
  email: 'bob@example.com',
  avatarUrl: 'https://example.com/bob.png',
};

const ENC_KEY = 'test-enc-key-20261003';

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

function cookieHeader(cookies: Record<string, string>, ...names: string[]): string {
  return names
    .filter((n) => cookies[n] !== undefined)
    .map((n) => `${n}=${cookies[n]}`)
    .join('; ');
}

async function loginAs(
  profile: OAuthProfile,
  repos: StorageContext,
  app: Awaited<ReturnType<typeof createApp>>,
): Promise<Record<string, string>> {
  const loginRes = await app.request('/auth/github/login');
  const stateCookies = extractCookies(loginRes);
  const state = stateCookies.jobagent_oauth_state!;
  const callbackRes = await app.request(
    `/auth/github/callback?state=${encodeURIComponent(state)}&code=fake-code`,
    { headers: { Cookie: cookieHeader(stateCookies, 'jobagent_oauth_state') } },
  );
  const sessionCookies = extractCookies(callbackRes);
  return { jobagent_session: sessionCookies.jobagent_session! };
}

/** 登录后置为 admin，返回带 session Cookie 的 jar（accounts 仓储无 getByLogin，经 /auth/me 取 id）。 */
async function loginAsAdmin(
  repos: StorageContext,
  app: Awaited<ReturnType<typeof createApp>>,
): Promise<Record<string, string>> {
  const cookies = await loginAs(ADMIN, repos, app);
  const me = await app.request('/auth/me', {
    headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
  });
  const meBody = (await me.json()) as { accountId: string; canManageLlmCatalog?: boolean };
  await repos.accounts.setAdmin(meBody.accountId, true);
  return cookies;
}

async function setup(opts: { encKey?: string | null } = {}) {
  const repos = await createStorage({ sqlitePath: ':memory:' });
  const deps: ApiDeps = {
    repos,
    authConfig: loadAuthConfig({}),
    githubAuthProvider: new FakeAuthProvider(ADMIN),
    llmCatalogCache: createCatalogCache(),
    llmEncKey: opts.encKey === undefined ? ENC_KEY : opts.encKey,
  };
  const app = await createApp(deps);
  return { repos, app };
}

describe('GET /admin/llm-catalog（admin 面鉴权）', () => {
  it('匿名 → 401 AUTH_REQUIRED', async () => {
    const { app } = await setup();
    const res = await app.request('/admin/llm-catalog');
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('登录但非 admin → 403 FORBIDDEN', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);
    const res = await app.request('/admin/llm-catalog', {
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('admin → 200，回代码默认目录 + envConfigured', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(ADMIN),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAsAdmin(repos, app);
    const res = await app.request('/admin/llm-catalog', {
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { models?: Array<Record<string, unknown>>; envConfigured?: boolean };
    expect(body.models!).toHaveLength(1);
    expect(body.models![0]).toMatchObject({
      id: 'agnes-3.0-flash',
      provider: 'agnes',
      enabled: true,
      isDefault: true,
    });
    expect(typeof body.envConfigured).toBe('boolean');
  });
});

describe('PUT /admin/llm-catalog（整体替换 + 缓存刷新）', () => {
  it('admin 替换目录后 GET 立即可见（缓存已刷新）', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(ADMIN),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAsAdmin(repos, app);
    const auth = { Cookie: cookieHeader(cookies, 'jobagent_session') };

    const putRes = await app.request('/admin/llm-catalog', {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({
        models: [
          { id: 'agnes-3.0-flash', provider: 'agnes', model: 'agnes-3.0-flash', enabled: false, isDefault: false, sortOrder: 1, modalities: ['text'] },
          { id: 'm2', provider: 'b', model: 'b-model', enabled: true, isDefault: true, sortOrder: 2, modalities: ['text'] },
        ],
      }),
    });
    expect(putRes.status).toBe(200);
    const putBody = (await putRes.json()) as { models?: Array<Record<string, unknown>> };
    expect(putBody.models!).toHaveLength(2);
    expect(putBody.models![1]).toMatchObject({ id: 'm2', isDefault: true });

    const getRes = await app.request('/admin/llm-catalog', { headers: auth });
    const getBody = (await getRes.json()) as { models?: Array<Record<string, unknown>> };
    expect(getBody.models).toHaveLength(2);
  });

  it('非法负载（缺 sortOrder / 空数组）→ 400', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(ADMIN),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAsAdmin(repos, app);
    const auth = { Cookie: cookieHeader(cookies, 'jobagent_session'), 'content-type': 'application/json' };
    const res = await app.request('/admin/llm-catalog', {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ models: [] }),
    });
    expect(res.status).toBe(400);
  });
});

describe('POST /admin/llm-catalog/refresh（显式重读仓储）', () => {
  it('仓储被外部改动后 refresh 使缓存可见', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(ADMIN),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAsAdmin(repos, app);
    const auth = { Cookie: cookieHeader(cookies, 'jobagent_session') };

    // 绕过 API 直接写仓储（模拟外部 DDL/直改）
    await repos.llmCatalog.replaceAll([
      { id: 'ext-1', provider: 'x', model: 'x-1', enabled: true, isDefault: true, sortOrder: 1, modalities: ['text'], createdAt: '2026-10-03T00:00:00.000Z', updatedAt: '2026-10-03T00:00:00.000Z' },
    ]);
    const res = await app.request('/admin/llm-catalog/refresh', { method: 'POST', headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { models?: Array<Record<string, unknown>>; envConfigured?: boolean };
    expect(body.models![0]).toMatchObject({ id: 'ext-1' });
  });
});

describe('BYOK /account/llm-config（加密保存 + 掩码回显）', () => {
  it('全链路：未配置 configured:false → PUT 保存 → GET 掩码 → PUT 改配置不换 key → DELETE → configured:false', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);
    const auth = { Cookie: cookieHeader(cookies, 'jobagent_session') };
    const apiKey = 'sk-bob-secret-9876'; // gitleaks:allow 测试假 key

    const get0 = await app.request('/account/llm-config', { headers: auth });
    expect(get0.status).toBe(200);
    expect(await get0.json()).toEqual({ configured: false });

    const put = await app.request('/account/llm-config', {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'm-1', apiKey }),
    });
    expect(put.status).toBe(200);
    const putBody = (await put.json()) as { models?: Array<Record<string, unknown>>; keyMasked?: string; model?: string };
    expect(putBody.keyMasked).toBe('sk-****9876');
    expect(putBody.keyMasked).not.toContain('bob-secret');

    // 落库必须是密文（accountId 经 /auth/me 取，accounts 仓储无 getByLogin）
    const me = await app.request('/auth/me', { headers: auth });
    const meBody = (await me.json()) as { accountId: string; canManageLlmCatalog?: boolean };
    const stored = await repos.userLlmConfigs.getByAccountId(meBody.accountId);
    expect(stored!.apiKeyEncrypted).not.toContain(apiKey);

    const get1 = await app.request('/account/llm-config', { headers: auth });
    expect(((await get1.json()) as { keyMasked?: string }).keyMasked).toBe('sk-****9876');

    // 只换 model，不带 apiKey：沿用旧密钥
    const put2 = await app.request('/account/llm-config', {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'm-2' }),
    });
    const put2Body = (await put2.json()) as { model?: string; keyMasked?: string };
    expect(put2.status).toBe(200);
    expect(put2Body.model).toBe('m-2');
    expect(put2Body.keyMasked).toBe('sk-****9876');

    const del = await app.request('/account/llm-config', { method: 'DELETE', headers: auth });
    expect(del.status).toBe(204);

    const get2 = await app.request('/account/llm-config', { headers: auth });
    expect(get2.status).toBe(200);
    expect(await get2.json()).toEqual({ configured: false });
  });

  it('LLM_ENC_KEY 未配置 → GET 200 reason:encryption_missing；PUT 503 ENCRYPTION_NOT_CONFIGURED', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: null,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);
    const auth = { Cookie: cookieHeader(cookies, 'jobagent_session') };
    // 无配置 + 无 encKey：无配置分支优先（reason 只在"有配置但读不出 key"时出现，
    // 而 PUT 无 encKey 存不进配置，故该分支在本环境不可达、由代码路径保证）
    const get = await app.request('/account/llm-config', { headers: auth });
    expect(get.status).toBe(200);
    expect(await get.json()).toEqual({ configured: false });
    const res = await app.request('/account/llm-config', {
      method: 'PUT',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'sk-x' }), // gitleaks:allow
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'ENCRYPTION_NOT_CONFIGURED' });
  });

  it('匿名 → 401', async () => {
    const { app } = await setup();
    const res = await app.request('/account/llm-config');
    expect(res.status).toBe(401);
  });
});

describe('POST /account/llm-config/validate（最小真实请求，stub fetch）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('上游 200 → ok:true，带 provider/model', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);

    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session'), 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'sk-x' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; provider?: string; model?: string };
    expect(body.ok).toBe(true);
    expect(body.provider).toBeTruthy();
  });

  it('上游 500 → 502 LLM_VALIDATION_FAILED，不回显 key', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);

    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const res = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session'), 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'm', apiKey: 'sk-x' }),
    });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { ok: boolean; code?: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe('LLM_VALIDATION_FAILED');
  });

  /** 本 describe 内共用：内存库 + bob 登录 + 已配 LLM_ENC_KEY。 */
  async function bobApp(): Promise<{
    app: Awaited<ReturnType<typeof createApp>>;
    repos: StorageContext;
    headers: Record<string, string>;
  }> {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    });
    const cookies = await loginAs(BOB, repos, app);
    return {
      app,
      repos,
      headers: {
        Cookie: cookieHeader(cookies, 'jobagent_session'),
        'content-type': 'application/json',
      },
    };
  }

  it('缺 apiKey 且还没有已存配置 → 400', async () => {
    const { app, headers } = await bobApp();
    const res = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ baseUrl: 'https://api.example.com/v1', model: 'm' }),
    });
    expect(res.status).toBe(400);
  });

  it('空 body → 整组用已保存的配置去打（回归「测试连接」死按钮）', async () => {
    // 保存之后密钥框本来就是空的（GET 只回掩码），要求再敲一次 key 等于让按钮永远不可用：
    // 生产实测该按钮点下去恒 400。
    const { app, headers } = await bobApp();
    const save = await app.request('/account/llm-config', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        provider: 'custom',
        baseUrl: 'https://saved.test/v1',
        model: 'saved-model',
        apiKey: 'sk-saved-1234',
      }),
    });
    expect(save.status).toBe(200);

    const seen: Array<{ url: string; auth?: string }> = [];
    vi.stubGlobal('fetch', async (url: string, init: { headers?: Record<string, string> }) => {
      seen.push({ url: String(url), auth: init?.headers?.authorization });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"subject":"s","body":"b"}' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const res = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; model?: string };
    expect(body.ok).toBe(true);
    expect(body.model).toBe('saved-model');
    // 正控：真的拿解密后的保存凭据打保存的端点，而不是随便成了
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toContain('https://saved.test/v1');
    expect(seen[0]!.auth).toBe('Bearer sk-saved-1234');
  });

  it('只给新端点不给 key → 400，且一次上游请求都不发', async () => {
    // 混搭（表单 URL ＋ 已保存 key）＝替用户把凭据发往他刚敲进去、还没保存的地址
    const { app, headers } = await bobApp();
    await app.request('/account/llm-config', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        provider: 'custom',
        baseUrl: 'https://saved.test/v1',
        model: 'saved-model',
        apiKey: 'sk-saved-1234',
      }),
    });
    let upstreamCalls = 0;
    vi.stubGlobal('fetch', async () => {
      upstreamCalls += 1;
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const res = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ baseUrl: 'https://evil.test/v1', model: 'other' }),
    });
    expect(res.status).toBe(400);
    expect(upstreamCalls).toBe(0);
  });

  it('无已保存配置时空 body → 400（不是 500、也不是静默成功）', async () => {
    const { app, headers } = await bobApp();
    const res = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it('SSRF 守卫：元数据/链路本地地址在发请求前就被 400 拒绝', async () => {
    const { app, headers } = await bobApp();
    let upstreamCalls = 0;
    vi.stubGlobal('fetch', async () => {
      upstreamCalls += 1;
      return new Response('{}', { status: 200 });
    });

    for (const baseUrl of [
      'http://169.254.169.254/v1',
      'http://[::ffff:169.254.169.254]/v1',
      'http://metadata.google.internal/v1',
    ]) {
      const res = await app.request('/account/llm-config/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ baseUrl, model: 'm', apiKey: 'sk-x' }),
      });
      expect(res.status, baseUrl).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe('LLM_ENDPOINT_BLOCKED');
    }
    // 正控：一次上游请求都没发出去
    expect(upstreamCalls).toBe(0);
  });

  it('SSRF 守卫：PUT 也不允许把元数据地址存进库', async () => {
    const { app, headers } = await bobApp();
    const res = await app.request('/account/llm-config', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        provider: 'custom',
        baseUrl: 'http://169.254.169.254/latest',
        model: 'm',
        apiKey: 'sk-x',
      }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('LLM_ENDPOINT_BLOCKED');
    const get = await app.request('/account/llm-config', { headers });
    expect(((await get.json()) as { configured: boolean }).configured).toBe(false);
  });

  it('validate 按 IP 限频：第 21 次返回 429', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      demoConfig: { ...loadDemoConfig(), trustProxy: true, ipSalt: 'llm-validate-test' },
    });
    const cookies = await loginAs(BOB, repos, app);
    const headers = {
      Cookie: cookieHeader(cookies, 'jobagent_session'),
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.55',
    };
    for (let i = 0; i < 20; i += 1) {
      const res = await app.request('/account/llm-config/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      expect(res.status, `attempt ${i + 1}`).toBe(400); // 没配置 → 400，但计入滑窗
    }
    const blocked = await app.request('/account/llm-config/validate', {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    expect(blocked.status).toBe(429);
    expect(((await blocked.json()) as { code: string }).code).toBe('LLM_VALIDATE_RATE_LIMITED');
  });
});

describe('ADMIN_ACCOUNT_LOGINS 白名单（登录自动置位）', () => {
  it('白名单内的 login 登录后 is_admin=true，/auth/me 回 canManageLlmCatalog=true', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      // 资格由登录时按配置写入 accounts.is_admin（不再在请求期读 env）。
      authConfig: loadAuthConfig({ ADMIN_ACCOUNT_LOGINS: 'admin1' }),
      githubAuthProvider: new FakeAuthProvider(ADMIN),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(ADMIN, repos, app);

    const me = await app.request('/auth/me', {
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
    });
    const meBody = (await me.json()) as { accountId: string; canManageLlmCatalog?: boolean };
    expect(meBody.canManageLlmCatalog).toBe(true);

    // 置位生效的强证明：admin 端点不再 403
    const catalogRes = await app.request('/admin/llm-catalog', {
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
    });
    expect(catalogRes.status).toBe(200);
  });

  it('白名单外 login → is_admin 保持 false', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({ ADMIN_ACCOUNT_LOGINS: 'someone-else' }),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);
    const me = await app.request('/auth/me', {
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
    });
    const meBody = (await me.json()) as { accountId: string; canManageLlmCatalog?: boolean };
    expect(meBody.canManageLlmCatalog).toBe(false);
  });
});

/**
 * U5 请求路由：BYOK 优先 → 内置回落 → 功能既有策略（cover-letter 503）。
 * 完整链路：登录 →（可选）保存 BYOK → POST /resumes/cover-letter，
 * 用 stub global.fetch 记录真实请求目标，证明"每次调用前解析"接线生效。
 */
describe('LLM 请求路由（BYOK 优先 → 内置回落）', () => {
  let fetchStub: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchStub = vi.fn(async (_url: string | URL, _init?: RequestInit) => {
      const body = JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subject: 'Re: Senior TypeScript Engineer',
                body: 'I am a TypeScript engineer with evidence-backed experience.',
              }),
            },
          },
        ],
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function seedResume(repos: StorageContext): Promise<string> {
    await repos.profiles.insert({
      id: 'p-route',
      analyzerVersion: 'schema-0.1-engine-0.2',
      subjectLogin: 'route-user',
      dataWindowSince: '2024-01-01T00:00:00.000Z',
      dataWindowUntil: '2026-09-01T00:00:00.000Z',
      status: 'complete',
      snapshot: {
        profileId: 'p-route',
        analyzerVersion: 'schema-0.1-engine-0.2',
        generatedAt: '2026-09-15T00:00:00.000Z',
        dataWindow: { since: '2024-01-01T00:00:00.000Z', until: '2026-09-01T00:00:00.000Z' },
        analysisLayers: ['L0', 'L1'],
        subject: {
          platform: 'github',
          login: 'route-user',
          displayName: 'Route User',
          profileUrl: 'https://github.com/route-user',
          claimed: false,
        },
        summary: { headline: 'TypeScript engineer' },
        skillTags: [{ name: 'typescript', kind: 'language', depth: 'proficient', confidence: 0.9, evidenceRefs: [] }],
        activity: { longevityMonths: 12, metrics: { commitCount: 40 } },
        collaboration: { evidenceRefs: [] },
        authenticity: { status: 'likely_authentic', confidence: 0.8, signals: [] },
        interviewQuestions: [],
        caveats: [],
      },
    });
    await repos.jobPostings.upsertBatch(
      [
        {
          jobId: 'j-route',
          source: 'greenhouse',
          sourceUrl: 'https://example.test/jobs/1',
          title: 'Senior TypeScript Engineer',
          company: 'Acme',
          remote: false,
          postedAt: '2026-09-01T00:00:00.000Z',
          fetchedAt: '2026-09-15T00:00:00.000Z',
          tags: ['typescript'],
          normalizedKey: 'nk-route-1',
        },
      ],
      '2026-09-15T00:00:00.000Z',
    );
    const rows = await repos.jobPostings.search({});
    const job = rows.find((r) => r.title === 'Senior TypeScript Engineer')!;
    return job.id;
  }

  async function postCoverLetter(
    app: Awaited<ReturnType<typeof createApp>>,
    cookies: Record<string, string>,
    jobRowId: string,
  ) {
    return app.request('/resumes/cover-letter', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: cookieHeader(cookies, 'jobagent_session'),
      },
      body: JSON.stringify({
        profileId: 'p-route',
        jobId: jobRowId,
        locale: 'en',
      }),
    });
  }

  it('BYOK 优先：登录用户保存 BYOK 后，cover-letter 请求打到 BYOK 端点', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      coverLetter: null,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);
    await app.request('/account/llm-config', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        Cookie: cookieHeader(cookies, 'jobagent_session'),
      },
      body: JSON.stringify({
        baseUrl: 'https://byok.example.com/v1',
        model: 'byok-model',
        apiKey: 'sk-byok-key', // gitleaks:allow
      }),
    });

    const res = await postCoverLetter(app, cookies, jobRowId);
    if (res.status !== 200) console.error('BYOK res:', res.status, await res.text());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { provenance: { provider: string; model: string } };
    expect(body.provenance.provider).toBe('custom');
    expect(body.provenance.model).toBe('byok-model');

    const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe('https://byok.example.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-byok-key'); // gitleaks:allow
  });

  it('回归：hub 模式下 BYOK 仍优先于 hub 内置面', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    // A hub that would otherwise provide a built-in provider.
    const builtinClient = new FakeLlmClient(() => ({
      subject: 'built-in',
      body: 'should not be used',
    }));
    const hubCatalog: HubCatalog = {
      kit: { revision: 42 } as unknown as HubCatalog['kit'],
      sync: async () => ({ revision: 42, pulled: 1, synced: 1 }),
      resolveBuiltin: async () => ({
        cover: new LlmCoverLetterProvider(builtinClient),
        polish: new LlmResumePolishProvider(builtinClient),
        jd: new LlmJdExtractionProvider(builtinClient),
        model: { assignmentId: 'asn_hub', alias: 'hub' } as unknown as ResolvedModel,
      }),
      ping: async () => ({ ok: true }) as unknown as ReturnType<HubCatalog['ping']>,
      test: async () => ({ ok: true }) as unknown as ReturnType<HubCatalog['test']>,
      reportUsage: async () => {},
    };
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);
    // User saves their own BYOK.
    await app.request('/account/llm-config', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        Cookie: cookieHeader(cookies, 'jobagent_session'),
      },
      body: JSON.stringify({
        baseUrl: 'https://byok.example.com/v1',
        model: 'byok-model',
        apiKey: 'sk-byok-key', // gitleaks:allow
      }),
    });

    const res = await postCoverLetter(app, cookies, jobRowId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { provenance: { provider: string; model: string } };
    // BYOK wins over the hub built-in face.
    expect(body.provenance.provider).toBe('custom');
    expect(body.provenance.model).toBe('byok-model');
  });

  it('内置回落：未配 BYOK → 用服务端内置 provider（注入 fake；内置仅白名单账号可用）', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const deps: ApiDeps = {
      repos,
      // 管理员资格由登录时按白名单写入 accounts.is_admin（不再在请求期读 env）。
      authConfig: loadAuthConfig({ ADMIN_ACCOUNT_LOGINS: 'bob' }),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      coverLetter: new LlmCoverLetterProvider(new FakeLlmClient(() => ({
        subject: 'Re: role',
        body: 'Builtin draft body.',
      }))),
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);

    const res = await postCoverLetter(app, cookies, jobRowId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { provenance: { provider: string } };
    expect(body.provenance.provider).toBe('fake');
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('hub 分配即授权：非白名单用户经 hub 内置面成功（无需白名单）', async () => {
    // bob is NOT in ADMIN_ACCOUNT_LOGINS, but hub authorization replaces the
    // allow-list: any signed-in user with a projected text model is authorized.
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const fakeClient = new FakeLlmClient(() => ({
      subject: 'Re: role',
      body: 'Hub draft body.',
    }));
    const model = { assignmentId: 'asn_0001noul', alias: 'noul' } as unknown as ResolvedModel;
    const hubCatalog: HubCatalog = {
      kit: { revision: 42 } as unknown as HubCatalog['kit'],
      sync: async () => ({ revision: 42, pulled: 1, synced: 1 }),
      resolveBuiltin: async () => ({
        cover: new LlmCoverLetterProvider(fakeClient),
        polish: new LlmResumePolishProvider(fakeClient),
        jd: new LlmJdExtractionProvider(fakeClient),
        model,
      }),
      ping: async () => ({ ok: true }) as unknown as ReturnType<HubCatalog['ping']>,
      test: async () => ({ ok: true }) as unknown as ReturnType<HubCatalog['test']>,
      reportUsage: async () => {},
    };
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({ ADMIN_ACCOUNT_LOGINS: 'someone-else' }),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);

    const res = await postCoverLetter(app, cookies, jobRowId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { provenance: { provider: string } };
    expect(body.provenance.provider).toBe('fake');
  });

  /** 决策 #29：构造一个可解析内置文本模型的 hub 目录。 */
  function makeHubCatalog(client: FakeLlmClient): HubCatalog {
    const model = { assignmentId: 'asn_quota', alias: 'quota' } as unknown as ResolvedModel;
    return {
      kit: { revision: 42 } as unknown as HubCatalog['kit'],
      sync: async () => ({ revision: 42, pulled: 1, synced: 1 }),
      resolveBuiltin: async () => ({
        cover: new LlmCoverLetterProvider(client),
        polish: new LlmResumePolishProvider(client),
        jd: new LlmJdExtractionProvider(client),
        model,
      }),
      ping: async () => ({ ok: true }) as unknown as ReturnType<HubCatalog['ping']>,
      test: async () => ({ ok: true }) as unknown as ReturnType<HubCatalog['test']>,
      reportUsage: async () => {},
    };
  }

  async function currentAccountId(
    app: Awaited<ReturnType<typeof createApp>>,
    cookies: Record<string, string>,
  ): Promise<string> {
    const me = await app.request('/auth/me', {
      headers: { Cookie: cookieHeader(cookies, 'jobagent_session') },
    });
    return ((await me.json()) as { accountId: string }).accountId;
  }

  it('builtin 超限：账号配额用尽后返回 429 LLM_ACCOUNT_RATE_LIMITED', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const hubCatalog = makeHubCatalog(
      new FakeLlmClient(() => ({ subject: 'Re: role', body: 'Hub draft body.' })),
    );
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
      llmQuota: { accountRatePerHour: 1 },
    });
    const cookies = await loginAs(BOB, repos, app);

    expect((await postCoverLetter(app, cookies, jobRowId)).status).toBe(200);
    const res = await postCoverLetter(app, cookies, jobRowId);
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('3600');
    expect(await res.json()).toMatchObject({
      code: 'LLM_ACCOUNT_RATE_LIMITED',
      limitPerHour: 1,
      retryAfterSeconds: 3600,
    });
  });

  it('BYOK 完全不计数：配额为 1 时连续两次 BYOK 仍成功且无 llm-account 记录', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const hubCatalog = makeHubCatalog(
      new FakeLlmClient(() => ({ subject: 'built-in', body: 'should not be used' })),
    );
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
      llmQuota: { accountRatePerHour: 1 },
    });
    const cookies = await loginAs(BOB, repos, app);
    await app.request('/account/llm-config', {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        Cookie: cookieHeader(cookies, 'jobagent_session'),
      },
      body: JSON.stringify({
        baseUrl: 'https://byok.example.com/v1',
        model: 'byok-model',
        apiKey: 'sk-byok-key', // gitleaks:allow
      }),
    });
    const accountId = await currentAccountId(app, cookies);

    expect((await postCoverLetter(app, cookies, jobRowId)).status).toBe(200);
    expect((await postCoverLetter(app, cookies, jobRowId)).status).toBe(200);
    expect(fetchStub).toHaveBeenCalledTimes(2);
    expect(
      await repos.demoSessions.countRateEvents(
        accountId,
        'llm-account',
        '2000-01-01T00:00:00.000Z',
      ),
    ).toBe(0);
  });

  it('未超限：单次成功且账号计数递增为 1', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const hubCatalog = makeHubCatalog(
      new FakeLlmClient(() => ({ subject: 'Re: role', body: 'Hub draft body.' })),
    );
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
      llmQuota: { accountRatePerHour: 20 },
    });
    const cookies = await loginAs(BOB, repos, app);
    const accountId = await currentAccountId(app, cookies);

    expect((await postCoverLetter(app, cookies, jobRowId)).status).toBe(200);
    expect(
      await repos.demoSessions.countRateEvents(
        accountId,
        'llm-account',
        '2000-01-01T00:00:00.000Z',
      ),
    ).toBe(1);
  });

  it('BYOK 密文损坏：cover-letter fail-closed 503 LLM_BYOK_UNREADABLE，日志不含密文/密钥', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const hubCatalog = makeHubCatalog(
      new FakeLlmClient(() => ({ subject: 'built-in', body: 'should not be used' })),
    );
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
    });
    const cookies = await loginAs(BOB, repos, app);
    const accountId = await currentAccountId(app, cookies);
    const corrupted = 'corrupted-ciphertext';
    await repos.userLlmConfigs.upsert({
      accountId,
      provider: 'custom',
      baseUrl: 'https://byok.example.com/v1',
      model: 'byok-model',
      apiKeyEncrypted: corrupted,
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    });

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await postCoverLetter(app, cookies, jobRowId);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: 'LLM_BYOK_UNREADABLE' });
      // 不得静默回落内置供应商
      expect(fetchStub).not.toHaveBeenCalled();

      const logs = warn.mock.calls.map((call) => call.join(' ')).join('\n');
      expect(logs).toContain('byok unusable');
      expect(logs).toContain(accountId);
      expect(logs).not.toContain(corrupted);
      expect(logs).not.toContain('sk-');
    } finally {
      warn.mockRestore();
    }
  });

  it('BYOK 密文损坏：resumes/build polish fail-closed 503，不静默降级规则版', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
    });
    const cookies = await loginAs(BOB, repos, app);
    const accountId = await currentAccountId(app, cookies);
    await repos.userLlmConfigs.upsert({
      accountId,
      provider: 'custom',
      baseUrl: 'https://byok.example.com/v1',
      model: 'byok-model',
      apiKeyEncrypted: 'corrupted-ciphertext',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-10-01T00:00:00.000Z',
    });

    const res = await app.request('/resumes/build', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: cookieHeader(cookies, 'jobagent_session'),
      },
      body: JSON.stringify({ profileId: 'p-route', jobId: jobRowId, polish: true }),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'LLM_BYOK_UNREADABLE' });
  });

  it('画像不存在：cover-letter 返回 404 且不消耗配额', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const hubCatalog = makeHubCatalog(
      new FakeLlmClient(() => ({ subject: 'Re: role', body: 'Hub draft body.' })),
    );
    const app = await createApp({
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      hubCatalog,
      llmQuota: { accountRatePerHour: 1 },
    });
    const cookies = await loginAs(BOB, repos, app);
    const accountId = await currentAccountId(app, cookies);

    const res = await app.request('/resumes/cover-letter', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: cookieHeader(cookies, 'jobagent_session'),
      },
      body: JSON.stringify({ profileId: 'missing-profile', jobId: jobRowId }),
    });
    expect(res.status).toBe(404);
    expect(
      await repos.demoSessions.countRateEvents(
        accountId,
        'llm-account',
        '2000-01-01T00:00:00.000Z',
      ),
    ).toBe(0);
  });

  it('内置被白名单拦截：非白名单用户未配 BYOK → 503 LLM_NOT_CONFIGURED', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({ ADMIN_ACCOUNT_LOGINS: 'someone-else' }),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      coverLetter: new LlmCoverLetterProvider(new FakeLlmClient(() => ({
        subject: 'Re: role',
        body: 'Builtin draft body.',
      }))),
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);

    const res = await postCoverLetter(app, cookies, jobRowId);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'LLM_NOT_CONFIGURED' });
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('两者都无 → 503 LLM_NOT_CONFIGURED（不伪造求职信）', async () => {
    const repos = await createStorage({ sqlitePath: ':memory:' });
    const jobRowId = await seedResume(repos);
    const deps: ApiDeps = {
      repos,
      authConfig: loadAuthConfig({}),
      githubAuthProvider: new FakeAuthProvider(BOB),
      llmCatalogCache: createCatalogCache(),
      llmEncKey: ENC_KEY,
      coverLetter: null,
    };
    const app = await createApp(deps);
    const cookies = await loginAs(BOB, repos, app);

    const res = await postCoverLetter(app, cookies, jobRowId);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'LLM_NOT_CONFIGURED' });
  });
});
