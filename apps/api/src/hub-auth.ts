/**
 * model-hub 统一身份 provider（第三个 AuthPlatform，2026-12-07）。
 *
 * 与 GitHub / Gitee 并列挂在同一个 AuthProvider 端口下：hub 扮演 IdP，
 * 我们只做浏览器跳转 + 授权码换资料，会话与账号落库沿用既有逻辑。
 *
 * 配置复用目录同步已有的 MODEL_HUB_URL / MODEL_HUB_TOKEN，只额外需要一个
 * 产品 slug（MODEL_HUB_SSO_CLIENT_ID，默认 job-agent），因为 hub 的
 * /auth/authorize 要求显式 client_id，而 AuthProvider 端口只传 state/redirectUri。
 *
 * 与 GitHub 的差异（有意为之）：
 * - 没有 scope 概念，hub 按组织预授权决定 token 的 aud；
 * - 不做 PKCE：本端是 confidential client，token 端点用 project token 认证；
 * - login 取邮箱：hub 的身份唯一标识就是邮箱，且没有等价的「平台登录名」。
 *   这意味着 hub 登录的用户无法认领 GitHub 画像（accounts.login 对不上
 *   profiles.subject_login），这是账号合并议题，不在本次接入范围。
 */
import { OAuthExchangeError, type AuthPlatform, type AuthProvider, type OAuthProfile } from './auth-provider.js';

interface HubTokenResponse {
  user?: { id?: unknown; email?: unknown; display_name?: unknown };
}

export class HubAuthProvider implements AuthProvider {
  readonly platform: AuthPlatform = 'model-hub';

  constructor(
    private readonly hubUrl: string,
    /** 本产品在 hub 的项目 slug，作为 OAuth client_id */
    private readonly clientId: string,
    /** 项目 token，作为 OAuth client secret */
    private readonly projectToken: string,
    /**
     * 浏览器可达的 hub 地址。容器里 hubUrl 是服务名（model-hub:8791），
     * 浏览器解析不了；authorize 是一次跳转，必须用宿主视角的地址，
     * 而换码是服务端调用，继续走 hubUrl。缺省回退到 hubUrl（宿主直跑时两者相同）。
     */
    private readonly publicUrl: string = hubUrl,
  ) {}

  private get base(): string {
    return this.hubUrl.replace(/\/+$/, '');
  }

  private get publicBase(): string {
    return this.publicUrl.replace(/\/+$/, '');
  }

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(`${this.publicBase}/auth/authorize`);
    url.searchParams.set('client_id', this.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  async exchangeCodeForProfile(code: string, redirectUri: string): Promise<OAuthProfile> {
    let res: Response;
    try {
      res = await fetch(`${this.base}/pub/v1/auth/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.projectToken}`,
          'user-agent': 'jobagent',
        },
        body: JSON.stringify({ code, redirect_uri: redirectUri }),
      });
    } catch (err) {
      throw new OAuthExchangeError(`hub token request failed: ${(err as Error).message}`);
    }
    if (!res.ok) throw new OAuthExchangeError(`hub token endpoint returned ${res.status}`);

    const payload = (await res.json().catch(() => null)) as HubTokenResponse | null;
    const user = payload?.user;
    if (
      !user ||
      typeof user.id !== 'string' ||
      user.id === '' ||
      typeof user.email !== 'string' ||
      user.email === ''
    ) {
      throw new OAuthExchangeError('malformed user payload from model-hub');
    }
    return {
      platform: this.platform,
      providerAccountId: user.id,
      login: user.email,
      name: typeof user.display_name === 'string' ? user.display_name : null,
      email: user.email,
      avatarUrl: null,
    };
  }
}
