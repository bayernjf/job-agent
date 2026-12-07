/**
 * 登录入口选路（2026-12-07）。
 *
 * 三个登录墙（/my、/admin、/recruit）原来都把链接写死到 /auth/github/login。
 * hub 成为统一身份源之后，这个写死是错的：GitHub OAuth 未必配置（未配置时
 * 路由返回 501），而 hub 一定配置好了才有得跳。
 *
 * 所以按 LOGIN_PROVIDER 环境变量选路，默认 model-hub；想退回 GitHub 时设成
 * github 即可，不用改页面。这里刻意不请求 /auth/providers 探测——SSR 每渲染
 * 一页就多发一次内部请求，而 provider 属于部署期决策，配一次就定了。
 */
export type LoginProvider = 'model-hub' | 'github' | 'gitee';

const KNOWN: readonly LoginProvider[] = ['model-hub', 'github', 'gitee'];

/** 把 LOGIN_PROVIDER 原始值收敛到已知 provider；空/未知一律 model-hub。 */
export function resolveLoginProvider(raw: string | undefined): LoginProvider {
  const value = (raw ?? '').trim().toLowerCase();
  return (KNOWN as readonly string[]).includes(value) ? (value as LoginProvider) : 'model-hub';
}

/** 拼登录跳转地址；returnTo 会带深链，登录后回到原页面。 */
export function resolveLoginHref(apiBase: string, returnTo: string, raw?: string): string {
  const provider = resolveLoginProvider(raw);
  return `${apiBase}/auth/${provider}/login?return_to=${encodeURIComponent(returnTo)}`;
}

/** 页面里直接调：provider 读运行期环境变量（Astro SSR 在 node adapter 下可读）。 */
export function loginHref(apiBase: string, returnTo: string): string {
  return resolveLoginHref(apiBase, returnTo, process.env.LOGIN_PROVIDER);
}
